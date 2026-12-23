//! Local-first replication. SQLite is the local authority. Only immutable, versioned
//! files go in the user-selected directory. Filesystem calls run outside the DB mutex.
use crate::{
    AppState, backup,
    db::{Database, now_utc},
    error::{AppError, AppResult},
    wire_rows::{self, Fields, Rows, check, valid},
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

type Vector = BTreeMap<String, u64>;
type Shared = Arc<Mutex<Database>>;
const MAX: u64 = 32 * 1024 * 1024;
// A sync_local row is subject to SQLite's default 1,000,000,000 byte
// string limit. Even a legacy outbox entry that large fits in 32 files.
const MAX_PARTS: usize = 32;
fn err(msg: &str) -> AppError {
    AppError::Message(msg.into())
}
fn uid() -> String {
    Uuid::new_v4().to_string()
}
fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn db_lock(db: &Shared) -> AppResult<MutexGuard<'_, Database>> {
    db.lock().map_err(|_| err("无法读取本机资料库。"))
}
fn seq(v: &Vector, who: &str) -> u64 {
    *v.get(who).unwrap_or(&0)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: u8,
    library: String,
    owner: String,
    baseline: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    version: u8,
    library: String,
    device: String,
    number: u64,
    seen: Vector,
    at: String,
    rows: Rows,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    digest: String,
    batch: Batch,
}

// Fragment the *transport*, not the logical commit: steps, parents, purges,
// clock and conflict resolution must all be applied in the same transaction.
// The ordinary JSON packet remains byte-for-byte compatible with 0.5.x.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PartIndex {
    parts_version: u8,
    sha256: String,
    bytes: usize,
    part_bytes: usize,
}

impl PartIndex {
    fn count(&self) -> AppResult<usize> {
        check(
            self.parts_version == 1
                && self.sha256.len() == 64
                && self.sha256.bytes().all(|b| b.is_ascii_hexdigit())
                && (1..=MAX as usize).contains(&self.part_bytes),
        )?;
        let count = self.bytes.div_ceil(self.part_bytes);
        check((2..=MAX_PARTS).contains(&count))?;
        Ok(count)
    }

    fn name(&self, i: usize) -> String {
        format!("{}.{}.{i}.part", self.sha256, self.part_bytes)
    }
}
impl Batch {
    fn requires_backup(&self) -> bool {
        self.rows.values().any(|f| f.contains_key("purged") || f.contains_key("redacted"))
    }
    fn file(&self) -> String {
        if self.number == 1 && self.seen.is_empty() {
            "baseline.json".into()
        } else {
            format!("{}.{}.json", self.device, self.number)
        }
    }
    fn digest(&self) -> AppResult<String> {
        let data = serde_json::to_vec(self)?;
        // Leave room for the digest and JSON envelope. Refuse before a new
        // queue entry can be persisted, so editing down the source can retry.
        if data.len() > MAX_PARTS * MAX as usize - 128 {
            return Err(err("单次更改过大，未加入同步队列。请缩短超长备注后重试。"));
        }
        Ok(hash(&data))
    }
    fn bytes(&self) -> AppResult<Vec<u8>> {
        #[derive(Serialize)]
        struct Envelope<'a> {
            digest: String,
            batch: &'a Batch,
        }
        Ok(serde_json::to_vec(&Envelope {
            digest: self.digest()?,
            batch: self,
        })?)
    }
}
#[derive(Clone, Serialize, Deserialize)]
struct Candidate {
    device: String,
    number: u64,
    at: String,
    value: Value,
}
type Versions = BTreeMap<String, BTreeMap<String, Vec<Candidate>>>;
#[derive(Default, Serialize, Deserialize)]
struct Ledger {
    path: PathBuf,
    library: String,
    baseline: String,
    device: String,
    paused: bool,
    clock: Vector,
    versions: Versions,
    outbox: Vec<Batch>,
    receipts: BTreeMap<String, String>,
    sent: Option<String>,
    received: Option<String>,
    problem: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    workspace_id: String,
    path: PathBuf,
    library: String,
    device: String,
    paused: bool,
    pending: usize,
    peers: usize,
    sent: Option<String>,
    received: Option<String>,
    problem: Option<String>,
    conflicts: Vec<Conflict>,
}
#[derive(Serialize)]
struct Conflict {
    key: String,
    field: String,
    title: String,
    token: String,
    choices: Vec<Candidate>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    confirmation: String,
    path: PathBuf,
    library: String,
    lists: usize,
    tasks: usize,
    focus: usize,
    local_tasks: i64,
    local_lists: i64,
    local_focus: i64,
}
fn materialize(fields: &BTreeMap<String, Vec<Candidate>>) -> Fields {
    fields
        .iter()
        .filter_map(|(name, options)| {
            let win = options
                .iter()
                .max_by_key(|v| (name == "deleted" && !v.value.is_null(), &v.device, v.number))?;

            Some((name.clone(), win.value.clone()))
        })
        .collect()
}
fn different(field: &str, a: &Value, b: &Value) -> bool {
    match field {
        "created" | "position" => false,
        "deleted" | "archived" => a.is_null() != b.is_null(),
        "progress" => a.get(0) != b.get(0),
        _ => a != b,
    }
}

impl Ledger {
    fn load(d: &Database) -> AppResult<Self> {
        let data: Option<String> = d
            .conn
            .query_row("SELECT data FROM sync_local WHERE id=1", [], |r| r.get(0))
            .optional()?;
        match data {
            Some(s) => Ok(serde_json::from_str(&s)?),
            None => Ok(Self::default()),
        }
    }
    fn save(&self, d: &Database) -> AppResult<()> {
        d.conn.execute(
            "INSERT OR REPLACE INTO sync_local(id,data) VALUES(1,?1)",
            [serde_json::to_string(self)?],
        )?;
        Ok(())
    }
    fn conflicts(&self) -> AppResult<Vec<Conflict>> {
        let mut out = Vec::new();
        let parents = self
            .versions
            .values()
            .filter_map(|fields| fields.get("parent")?.first()?.value.as_str())
            .collect::<BTreeSet<_>>();
        for (key, fields) in &self.versions {
            for (field, options) in fields {
                if (field == "progress"
                    && key
                        .strip_prefix("b/")
                        .is_some_and(|id| parents.contains(id)))
                    || (field == "done" && fields.contains_key("stepProgress"))
                {
                    continue;
                }
                if options.len() < 2
                    || !options
                        .iter()
                        .skip(1)
                        .any(|v| different(field, &options[0].value, &v.value))
                {
                    continue;
                }
                let row = materialize(fields);
                let title = row
                    .get("title")
                    .or(row.get("name"))
                    .and_then(Value::as_str)
                    .unwrap_or("任务")
                    .to_owned();
                out.push(Conflict {
                    key: key.clone(),
                    field: field.clone(),
                    title,
                    token: hash(&serde_json::to_vec(&(key, field, options))?),
                    choices: options.clone(),
                });
            }
        }
        Ok(out)
    }
    fn status(self, workspace_id: String) -> AppResult<Status> {
        let conflicts = self.conflicts()?;
        Ok(Status {
            workspace_id,
            conflicts,
            path: self.path,
            library: self.library,
            device: self.device.clone(),
            paused: self.paused,
            pending: self.outbox.len(),
            peers: self.clock.keys().filter(|k| **k != self.device).count(),
            sent: self.sent,
            received: self.received,
            problem: self.problem,
        })
    }
    fn merge(&mut self, b: &Batch) -> AppResult<Rows> {
        check(
            b.number == seq(&self.clock, &b.device) + 1
                && b.seen.iter().all(|(k, n)| seq(&self.clock, k) >= *n),
        )?;
        let digest = b.digest()?;
        let mut modified = BTreeSet::new();
        for (key, patch) in &b.rows {
            let purge = patch.contains_key("purged");
            let redaction = patch.contains_key("redacted");
            if purge {
                check(
                    patch.len() == 1
                        && patch["purged"].as_u64() == Some(1)
                        && key.split_once('/').is_some_and(|(kind, id)| {
                            valid(id) && match kind {
                                "a" | "b" => matches!(b.version, 3 | 4),
                                "e" => b.version == 4,
                                _ => false,
                            }
                        }),
                )?;
            }
            if redaction {
                check(
                    b.version == 4 && patch.len() == 1
                        && key.strip_prefix("e/").is_some_and(valid),
                )?;
            }
            let fields = self.versions.entry(key.clone()).or_default();
            // Deletion wins over anonymization, which wins over a delayed
            // session with a title, independently of device ordering.
            if fields.contains_key("purged") || (!purge && fields.contains_key("redacted")) {
                continue;
            }
            if purge || redaction {
                fields.clear();
            }
            for (field, value) in patch {
                let versions = fields.entry(field.clone()).or_default();
                versions.retain(|old| seq(&b.seen, &old.device) < old.number);
                versions.push(Candidate {
                    device: b.device.clone(),
                    number: b.number,
                    at: b.at.clone(),
                    value: value.clone(),
                });
                versions.sort_by(|l, r| l.device.cmp(&r.device));
            }
            modified.insert(key.clone());
        }
        self.retire_children(&mut modified);
        self.clock.insert(b.device.clone(), b.number);
        self.receipts.insert(b.file(), digest);
        Ok(modified
            .into_iter()
            .map(|key| {
                let row = materialize(&self.versions[&key]);
                (key, row)
            })
            .collect())
    }

    fn retire_children(&mut self, modified: &mut BTreeSet<String>) {
        let gone: BTreeSet<String> = self
            .versions
            .iter()
            .filter(|(_, fields)| fields.contains_key("purged"))
            .filter_map(|(key, _)| key.strip_prefix("b/").map(str::to_owned))
            .collect();
        if gone.is_empty() {
            return;
        }
        self.versions.retain(|key, fields| {
            if key.starts_with("c/")
                && fields.get("parent").is_some_and(|options| {
                    options
                        .iter()
                        .any(|v| v.value.as_str().is_some_and(|id| gone.contains(id)))
                })
            {
                // A later step patch may contain just a title, with no parent ID.
                // Keep the association but discard every field of user content.
                fields.retain(|name, _| name == "parent");
                modified.remove(key);
            }
            if key
                .strip_prefix("d/")
                .and_then(|s| s.split_once('/'))
                .is_some_and(|(task, _)| gone.contains(task))
            {
                modified.remove(key);
                return false;
            }
            true
        });
    }
    fn queue(&mut self, rows: Rows) -> AppResult<Rows> {
        let b = Batch {
            version: if rows.iter().any(|(key, f)| {
                key.starts_with("e/") && (f.contains_key("purged") || f.contains_key("redacted"))
            }) {
                4
            } else if rows.values().any(|f| f.contains_key("purged")) {
                3
            } else {
                2
            },
            library: self.library.clone(),
            device: self.device.clone(),
            number: seq(&self.clock, &self.device) + 1,
            seen: self.clock.clone(),
            at: now_utc(),
            rows,
        };
        let changed = self.merge(&b)?;
        self.outbox.push(b);
        Ok(changed)
    }
    // Local committed rows are a durable journal even if the process exited before polling.
    // Always capture them before accepting foreign changes, including edits during slow file I/O.
    fn capture(&mut self, d: &Database, force: bool) -> AppResult<bool> {
        let mut rows = wire_rows::snapshot(d)?;
        let mut reordered = BTreeSet::new();
        let mut stationary = Vec::new();
        rows.retain(|key, fields| {
            if let Some(previous) = self.versions.get(key) {
                let prior = materialize(previous);
                // The project sidebar and each project's task order are independent.
                let group = if key.starts_with("a/") && fields.get("archived") == Some(&Value::Null) {
                    Some("projects")
                } else if key.starts_with("b/") {
                    fields.get("location").and_then(|v| v[0].as_str())
                } else {
                    None
                };
                if let Some(group) = group
                    && fields.get("deleted") == Some(&Value::Null)
                    && let Some(position) = fields.get("position")
                {
                    if prior.get("position") == Some(position) {
                        stationary.push((group.to_owned(), key.clone(), position.clone()));
                    } else {
                        reordered.insert(group.to_owned());
                    }
                }
                fields.retain(|k, v| prior.get(k) != Some(v));
            }
            !fields.is_empty()
        });
        // Concurrent drags must resolve as whole permutations. Include the unmoved
        // positions in the same batch so one device wins consistently for each list.
        for (group, key, position) in stationary {
            if reordered.contains(&group) {
                rows.entry(key)
                    .or_default()
                    .insert("position".into(), position);
            }
        }
        if rows.is_empty() && !force {
            return Ok(false);
        }
        self.queue(rows)?;
        Ok(true)
    }
    fn receive(&mut self, d: &mut Database, b: &Batch) -> AppResult<()> {
        let changes = self.merge(b)?;
        apply_batch(d, changes)?;
        self.received = Some(now_utc());
        Ok(())
    }
    fn resolve(
        &mut self,
        d: &mut Database,
        token: &str,
        choice: usize,
        text: Option<String>,
    ) -> AppResult<()> {
        let c = self
            .conflicts()?
            .into_iter()
            .find(|c| c.token == token)
            .ok_or_else(|| err("此冲突已更新，请重新选择。"))?;
        let mut value = c
            .choices
            .get(choice)
            .ok_or_else(|| err("请选择一个版本。"))?
            .value
            .clone();
        if let Some(text) = text {
            check(matches!(
                c.field.as_str(),
                "notes" | "description" | "title" | "name"
            ))?;
            value = Value::String(merged_text(&c.field, text)?);
        }
        let patch = Rows::from([(c.key, Fields::from([(c.field, value)]))]);
        apply_batch(d, self.queue(patch)?)?;
        self.save(d)
    }
}

// Match the title fields in the editors. Preserve multiline notes verbatim
// and allow choosing a pre-existing legacy value without rewriting it.
fn merged_text(field: &str, text: String) -> AppResult<String> {
    let (limit, message) = match field {
        "name" => (80, "仅限单行，长度为 1–80 个字符。"),
        "title" => (300, "仅限单行，长度为 1–300 个字符。"),
        _ => return Ok(text),
    };
    let trimmed = text.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > limit
        || text.chars().any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
    {
        return Err(err(message));
    }
    Ok(trimmed.to_owned())
}
/// Persist the terminal records even if the sync directory is offline or paused.
/// Old outbox packets are immutable, so peers receive those before the purge.
pub(crate) fn capture_purges(d: &Database) -> AppResult<()> {
    let mut s = Ledger::load(d)?;
    if !s.library.is_empty() && s.capture(d, false)? {
        s.save(d)?;
    }
    Ok(())
}

fn apply_batch(d: &mut Database, changes: Rows) -> AppResult<()> {
    let mut tasks = BTreeSet::new();
    let mut purging = false;
    for (key, fields) in &changes {
        if fields.contains_key("purged") {
            let (kind, id) = key
                .split_once('/')
                .ok_or_else(|| err("无法识别同步记录。"))?;
            check(id != d.inbox_id)?;
            if kind == "e" {
                d.conn.execute("INSERT OR IGNORE INTO focus_purged(id) VALUES(?1)", [id])?;
                d.conn.execute("DELETE FROM focus_history WHERE id=?1", [id])?;
            } else {
                d.conn.execute(
                    "INSERT OR IGNORE INTO purged(kind,id) VALUES(?1,?2)",
                    params![kind, id],
                )?;
                purging = true;
            }
        }
    }
    if purging {
        d.apply_purges()?;
    }
    for (key, fields) in changes {
        if fields.contains_key("purged") {
            continue;
        }
        if let Some(task) = key.strip_prefix("b/") {
            tasks.insert(task.to_string());
        }
        if let Some(parent) = fields.get("parent").and_then(Value::as_str) {
            tasks.insert(parent.to_string());
        }
        wire_rows::apply(d, &key, &fields)?;
    }
    fix_orphans(d)?;
    for task in tasks {
        d.roll_up(&task)?;
    }
    Ok(())
}
fn fix_orphans(d: &Database) -> AppResult<()> {
    d.conn.execute(
        "UPDATE tasks SET list_id=?1,removed_from=NULL,revision=revision+1,updated_at=?2
    WHERE deleted_at IS NULL AND list_id IN (SELECT id FROM lists WHERE deleted_at IS NOT NULL)",
        params![d.inbox_id, now_utc()],
    )?;
    Ok(())
}
fn folder(input: &str) -> AppResult<PathBuf> {
    let p = PathBuf::from(input.trim());
    crate::sync_path::validate(&p)?;
    if !p.is_dir() {
        return Err(err("请选择已存在的本机专用文件夹。"));
    }
    let abs = fs::canonicalize(&p)?;
    let local = fs::canonicalize(crate::paths::data_root()?)?;
    #[cfg(windows)]
    let (abs, local) = (
        PathBuf::from(abs.to_string_lossy().to_lowercase()),
        PathBuf::from(local.to_string_lossy().to_lowercase()),
    );
    if abs.starts_with(&local) || local.starts_with(&abs) {
        return Err(err("请选择本机资料库以外的专用目录。"));
    }
    Ok(p)
}
type FileStamp = (std::time::SystemTime, u64);

// Even an existence check must not follow a link in the synced directory.
fn regular_entry(path: &Path) -> AppResult<bool> {
    match fs::symlink_metadata(path) {
        Ok(m) => {
            check(m.is_file())?;
            Ok(true)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

fn file_stamp(path: &Path) -> AppResult<FileStamp> {
    let meta = fs::symlink_metadata(path)?;
    check(meta.is_file() && meta.len() <= MAX)?;
    Ok((meta.modified()?, meta.len()))
}
fn read_checked(path: &Path) -> AppResult<(Vec<u8>, FileStamp)> {
    let stamp = file_stamp(path)?;
    let mut bytes = Vec::new();
    File::open(path)?.take(MAX + 1).read_to_end(&mut bytes)?;
    check(bytes.len() as u64 == stamp.1)?;
    Ok((bytes, stamp))
}
fn read(path: &Path) -> AppResult<Vec<u8>> {
    Ok(read_checked(path)?.0)
}
fn publish(dir: &Path, file: &str, bytes: &[u8]) -> AppResult<()> {
    check(bytes.len() as u64 <= MAX)?;
    let dest = dir.join(file);
    if regular_entry(&dest)? {
        return if read(&dest)? == bytes {
            Ok(())
        } else {
            Err(err("同名批次的内容不一致，已保留原文件。"))
        };
    }
    let tmp = dir.join(format!("{}.tmp", uid()));
    let mut f = crate::paths::new_private_file(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    drop(f);
    // MoveFileW intentionally omits the replace-existing option. A concurrent
    // initializer or a replay must never overwrite someone else's file.
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn MoveFileW(from: *const u16, to: *const u16) -> i32;
        }
        let wide = |p: &Path| {
            p.as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect::<Vec<u16>>()
        };
        let from = wide(&tmp);
        let to = wide(&dest);
        if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    #[cfg(not(windows))]
    {
        fs::hard_link(&tmp, &dest)?;
        fs::remove_file(tmp)?;
    }
    Ok(())
}
fn publish_batch(dir: &Path, batch: &Batch) -> AppResult<()> {
    publish_packet(dir, &batch.file(), &batch.bytes()?, MAX as usize)
}

fn publish_packet(dir: &Path, name: &str, bytes: &[u8], part_bytes: usize) -> AppResult<()> {
    if bytes.len() <= part_bytes {
        return publish(dir, name, bytes);
    }
    let index = PartIndex {
        parts_version: 1,
        sha256: hash(bytes),
        bytes: bytes.len(),
        part_bytes,
    };
    index.count()?;
    // Only *.json files are discovery points. The index goes last, and
    // publishing the same immutable parts again after a crash is idempotent.
    for (i, chunk) in bytes.chunks(part_bytes).enumerate() {
        publish(dir, &index.name(i), chunk)?;
    }
    publish(dir, name, &serde_json::to_vec(&index)?)
}

fn packet_with_stamps(path: &Path, lib: &str) -> AppResult<(Packet, CachedPacket)> {
    let (mut bytes, stamp) = read_checked(path)?;
    let mut files = vec![(path.to_owned(), stamp)];
    if bytes.len() <= 512
        && let Ok(index) = serde_json::from_slice::<PartIndex>(&bytes)
    {
        let count = index.count()?;
        bytes.clear();
        for i in 0..count {
            let part = path.with_file_name(index.name(i));
            let (chunk, stamp) = read_checked(&part)
                .map_err(|_| err("正在等待同步分片，请确认 OneDrive 已下载完整。"))?;
            let expected = index.part_bytes.min(index.bytes - bytes.len());
            check(chunk.len() == expected)?;
            // Grow only as verified files arrive, never based on an untrusted
            // allocation size supplied by the index.
            bytes.extend_from_slice(&chunk);
            files.push((part, stamp));
        }
        check(bytes.len() == index.bytes && hash(&bytes) == index.sha256)?;
    }
    let packet: Packet = serde_json::from_slice(&bytes)?;
    drop(bytes);
    let b = &packet.batch;
    check(
        matches!(b.version, 1..=4)
            && b.library == lib
            && valid(&b.device)
            && b.number > 0
            && b.number < u64::MAX
            && seq(&b.seen, &b.device) == b.number - 1
            && b.seen.iter().all(|(k, n)| valid(k) && *n > 0)
            && chrono::DateTime::parse_from_rfc3339(&b.at).is_ok()
            && b.digest()? == packet.digest,
    )?;
    let cached = CachedPacket {
        files,
        digest: packet.digest.clone(),
    };
    Ok((packet, cached))
}
fn packet(path: &Path, lib: &str) -> AppResult<Packet> {
    Ok(packet_with_stamps(path, lib)?.0)
}
fn manifest(p: &Path) -> AppResult<Manifest> {
    let m: Manifest = serde_json::from_slice(
        &read(&p.join("manifest.json"))
            .map_err(|_| err("找不到资料库标识，请确认 OneDrive 已下载同步文件夹。"))?,
    )?;
    check(
        matches!(m.version, 1..=4)
            && valid(&m.library)
            && valid(&m.owner)
            && m.baseline.len() == 64,
    )?;
    Ok(m)
}
fn inspect(p: &Path) -> AppResult<Option<(Manifest, Batch)>> {
    if !regular_entry(&p.join("manifest.json"))? {
        for item in fs::read_dir(p)? {
            let name = item?.file_name().to_string_lossy().to_lowercase();
            if name != "desktop.ini" && name != "thumbs.db" {
                return Err(err(
                    "请使用空的专用文件夹。如需加入已有资料库，请等待 OneDrive 下载完整。",
                ));
            }
        }
        return Ok(None);
    }
    let m = manifest(p)?;
    let b = packet(&p.join("baseline.json"), &m.library)
        .map_err(|_| err("初始化文件尚未下载或校验失败，请等待 OneDrive 后重试。"))?;
    check(
        b.digest == m.baseline
            && b.batch.device == m.owner
            && b.batch.seen.is_empty()
            && b.batch.number == 1,
    )?;
    Ok(Some((m, b.batch)))
}

// Bind the consent screen to the actual directory, remote baseline, and
// local rows. This detects staleness, it does not authenticate a peer.
fn confirmation(d: &Database, p: &Path, initial: Option<&Manifest>) -> AppResult<String> {
    let remote = initial.map(|m| (&m.library, &m.owner, &m.baseline, m.version));
    let mut digest = Sha256::new();
    digest.update(serde_json::to_vec(&(&d.workspace_id, p, remote))?);
    // The ordered snapshot gives deterministic rows without retaining a
    // second serialized copy of an entire large workspace in memory.
    for row in wire_rows::snapshot(d)? {
        digest.update(serde_json::to_vec(&row)?);
    }
    Ok(digest.finalize().iter().map(|v| format!("{v:02x}")).collect())
}

#[cfg(test)]
fn connect(db: &Shared, p: PathBuf, expected: String) -> AppResult<()> {
    let token = preview_folder(db, p.clone())?.confirmation;
    connect_checked(db, p, expected, &token)
}

fn connect_checked(db: &Shared, p: PathBuf, expected: String, token: &str) -> AppResult<()> {
    let initial = inspect(&p)?;
    if initial
        .as_ref()
        .map(|(m, _)| m.library.as_str())
        .unwrap_or("")
        != expected
    {
        return Err(err("文件夹内容已更改，请重新检查。"));
    }
    let mut s;
    {
        let mut d = db_lock(db)?;
        if token != confirmation(&d, &p, initial.as_ref().map(|(m, _)| m))? {
            return Err(err("同步预览已变化，请重新检查文件夹。"));
        }
        s = Ledger::load(&d)?;
        if !s.library.is_empty() {
            if expected != s.library
                || initial
                    .as_ref()
                    .is_none_or(|(m, _)| m.baseline != s.baseline)
            {
                return Err(err("此电脑已有同步资料库。更换路径时请选择同一个资料库。"));
            }
            s.path = p;
            s.paused = false;
            s.problem = None;
            return s.save(&d);
        }
        backup::create_backup(&d)?;
        s.device = uid();
        s.path = p;
        if let Some((m, base)) = initial {
            s.library = m.library;
            s.baseline = m.baseline;
            return d.atomic(|d| {
                let local = wire_rows::snapshot(d)?;
                if base.rows.keys().any(|k| local.contains_key(k)) {
                    return Err(err(
                        "本机含有与初始化文件相同的记录标识，已取消合并并保留两份资料。",
                    ));
                }
                s.receive(d, &base)?;
                s.capture(d, true)?;
                s.save(d)
            });
        }
        s.library = uid();
        s.capture(&d, true)?;
    }
    let base = &s.outbox[0];
    s.baseline = base.digest()?;
    let manifest = Manifest {
        version: base.version,
        library: s.library.clone(),
        owner: s.device.clone(),
        baseline: s.baseline.clone(),
    };
    publish_batch(&s.path, base)?;
    publish(&s.path, "manifest.json", &serde_json::to_vec(&manifest)?)?;
    s.outbox.clear();
    s.sent = Some(now_utc());
    s.save(&*db_lock(db)?)
}

pub(crate) struct CachedPacket {
    files: Vec<(PathBuf, FileStamp)>,
    digest: String,
}
impl CachedPacket {
    fn unchanged(&self, digest: &str) -> bool {
        self.digest == digest
            && self
                .files
                .iter()
                .all(|(path, stamp)| file_stamp(path).is_ok_and(|s| s == *stamp))
    }
}
type Cache = BTreeMap<PathBuf, CachedPacket>;
#[derive(Default)]
pub struct Service(Mutex<Cache>);
impl Service {
    pub(crate) fn lock_for_restore(&self, deadline: std::time::Instant) -> AppResult<MutexGuard<'_, Cache>> {
        crate::backup::wait_for_lock(&self.0, deadline)
    }
    pub(crate) fn lock(&self) -> AppResult<MutexGuard<'_, Cache>> {
        self.0.lock().map_err(|_| err("同步服务不可用。"))
    }
}
struct Scan {
    batches: Vec<Batch>,
    warning: Option<String>,
}
fn scan(s: &Ledger, cache: &mut Cache) -> AppResult<Scan> {
    // Re-check restored/legacy paths and drives that may have been remapped.
    let checked = folder(s.path.to_str().ok_or_else(|| err("请选择已存在的本机专用文件夹。"))?)?;
    check(checked == s.path)?;
    let m = manifest(&s.path)?;
    if m.library != s.library || m.baseline != s.baseline {
        return Err(err("文件夹对应另一资料库，已停止收发。"));
    }
    let base = s.path.join("baseline.json");
    if !regular_entry(&base)? {
        return Err(err("缺少初始化文件，请等待 OneDrive 下载后重试。"));
    }
    let mut scan = Scan {
        batches: Vec::new(),
        warning: None,
    };
    let mut files = BTreeSet::new();
    let pending: BTreeSet<_> = s.outbox.iter().map(|b| b.file()).collect();
    let mut entries = vec![base];
    for item in fs::read_dir(&s.path)? {
        let path = item?.path();
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if !name.ends_with(".json") || name == "manifest.json" || name == "baseline.json" {
            continue;
        }
        entries.push(path);
    }
    for path in entries {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        files.insert(name.clone());
        // An interrupted publication may already have an index on disk.
        // Re-publishing below compares each existing file and restores missing
        // parts without changing the batch ID or any published history.
        if pending.contains(&name) {
            continue;
        }
        let result = (|| -> AppResult<()> {
            if let Some(digest) = s.receipts.get(&name)
                && cache
                    .get(&path)
                    .is_some_and(|entry| entry.unchanged(digest))
            {
                return Ok(());
            }
            let (Packet { digest, batch }, cached) = packet_with_stamps(&path, &s.library)?;
            if name == "baseline.json" {
                check(m.baseline == digest && batch.device == m.owner && batch.seen.is_empty())?;
            }
            if batch.file() != name {
                if s.receipts.get(&batch.file()) == Some(&digest) {
                    return Ok(());
                }
                return Err(err("发现被改名或重复的批次，已保留原文件。"));
            }
            match s.receipts.get(&name) {
                Some(old) if *old != digest => {
                    return Err(err("历史批次校验不一致，已保留本机数据。"));
                }
                Some(_) => {}
                None => {
                    check(batch.device != s.device && seq(&batch.seen, &m.owner) > 0)?;
                    scan.batches.push(batch);
                }
            }
            cache.insert(path.clone(), cached);
            Ok(())
        })();
        if let Err(e) = result {
            if name == "baseline.json" || s.receipts.contains_key(&name) {
                return Err(err(
                    "初始化或历史文件校验失败，暂停收发。请检查 OneDrive 文件。",
                ));
            }
            scan.warning = Some(format!(
                "已跳过异常文件 {}。{}",
                name.chars().take(64).collect::<String>(),
                e
            ));
        }
    }
    if s.receipts
        .keys()
        .any(|k| !files.contains(k) && !pending.contains(k))
    {
        return Err(err(
            "部分历史文件缺失。请等待下载或恢复原文件，任务不会因此被删除。",
        ));
    }
    for batch in &s.outbox {
        publish_batch(&s.path, batch)?;
    }
    scan.batches.sort_by_key(|b| b.number);
    Ok(scan)
}

// A failed folder scan can change the warning without changing any tasks.
// Return the two kinds of changes separately to avoid refreshing all views.
fn tick_checked(db: &Shared, cache: &mut Cache) -> AppResult<(bool, bool)> {
    let (mut s, capture_error) = {
        let d = db_lock(db)?;
        let mut s = Ledger::load(&d)?;
        if s.library.is_empty() || s.paused {
            return Ok((false, false));
        }
        let capture = s.capture(&d, false).and_then(|changed| {
            if changed {
                s.save(&d)?;
            }
            Ok(())
        });
        match capture {
            Ok(()) => (s, None),
            Err(e) => {
                // An accumulated outbox can fill the SQLite ledger row. Never
                // publish an uncommitted edit or merge over unsaved changes;
                // allow already durable batches to drain and retry next tick.
                drop(s);
                (
                    Ledger::load(&d)?,
                    Some(format!("本机修改尚未入队，将自动重试。{e}")),
                )
            }
        }
    };
    let result = scan(&s, cache);
    let mut d = db_lock(db)?;
    let old_problem = s.problem.take();
    let mut changed = false;
    let mut write = !s.outbox.is_empty();
    match result {
        Err(e) => s.problem = Some(format!("已保存在本机。{}", e)),
        Ok(mut scan) => {
            if !s.outbox.is_empty() {
                s.outbox.clear();
                s.sent = Some(now_utc());
            }
            let can_receive = capture_error.is_none();
            s.problem = capture_error.or(scan.warning);
            if can_receive && !scan.batches.is_empty() {
                s.capture(&d, false)?;
                let mut backed_up = false;
                while let Some(i) = scan
                    .batches
                    .iter()
                    .position(|b| b.seen.iter().all(|(k, n)| seq(&s.clock, k) >= *n))
                {
                    let batch = scan.batches.remove(i);
                    if !backed_up && batch.requires_backup() {
                        if backup::create_backup(&d).is_err() {
                            s.problem = Some("清空前备份失败，未删除任何内容。".into());
                            break;
                        }
                        backed_up = true;
                    }
                    let res = d.atomic(|d| {
                        s.receive(d, &batch)?;
                        fix_orphans(d)?;
                        s.save(d)
                    });
                    if let Err(e) = res {
                        // Reload the last committed cursor. Never acknowledge a rolled back batch.
                        s = Ledger::load(&d)?;
                        s.problem = Some(format!("有批次未应用，已保留原数据。{e}"));
                        break;
                    }
                    changed = true;
                }
                if !scan.batches.is_empty() && s.problem.is_none() {
                    s.problem = Some("正在等待缺失的前序批次，下载完成后会自动继续。".into())
                }
                write = true;
            }
        }
    }
    let status_changed = write || s.problem != old_problem;
    if status_changed {
        s.save(&d)?;
    }
    Ok((changed, status_changed))
}

#[cfg(test)]
fn tick(db: &Shared, cache: &mut Cache) -> AppResult<bool> {
    tick_checked(db, cache).map(|(changed, _)| changed)
}

fn status(db: &Shared) -> AppResult<Status> {
    let (ledger, workspace_id) = {
        let d = db_lock(db)?;
        (Ledger::load(&d)?, d.workspace_id.clone())
    };
    ledger.status(workspace_id)
}
fn refresh(app: &AppHandle) {
    crate::emit_refresh(app, "sync");
    let _ = app.emit("sync-received", ());
}
pub fn start(app: AppHandle, db: Shared) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(8));
            let service = app.state::<Service>();
            if let Ok(mut gate) = service.0.try_lock() {
                match tick_checked(&db, &mut gate) {
                    Ok((changed, status_changed)) => {
                        if changed {
                            refresh(&app);
                        }
                        // Includes successful retries after errors outside the ledger.
                        let _ = app.emit("sync-checked", status_changed);
                    }
                    Err(e) => {
                        let _ = app.emit("sync-error", e.to_string());
                    }
                }
            }
        }
    });
}

#[tauri::command]
pub async fn sync_status(state: tauri::State<'_, AppState>) -> AppResult<Status> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || status(&db))
        .await
        .map_err(|_| err("同步状态读取失败，将自动重试。"))?
}
#[tauri::command]
pub async fn inspect_folder(state: tauri::State<'_, AppState>, path: String) -> AppResult<Preview> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || preview_folder(&db, folder(&path)?))
        .await
        .map_err(|_| err("文件夹检查失败。"))?
}
fn preview_folder(db: &Shared, path: PathBuf) -> AppResult<Preview> {
    let original = inspect(&path)?;
    let d = db_lock(db)?;
    let mut p = Preview {
        confirmation: confirmation(&d, &path, original.as_ref().map(|(m, _)| m))?,
        path,
        library: String::new(),
        lists: 0,
        tasks: 0,
        focus: 0,
        local_lists: 0,
        local_tasks: 0,
        local_focus: 0,
    };
    if let Some((m, b)) = original {
        p.library = m.library;
        for (key, row) in b.rows {
            if row.contains_key("purged") {
                continue;
            }
            match key.split_once('/') {
                Some(("a", _)) => p.lists += 1,
                Some(("b", _)) => p.tasks += 1,
                Some(("e", _)) => p.focus += 1,
                _ => {}
            }
        }
    }
    p.local_focus = d.conn.query_row("SELECT count(*) FROM focus_history", [], |r| r.get(0))?;
    p.local_tasks = d
        .conn
        .query_row("SELECT count(*) FROM tasks", [], |r| r.get(0))?;
    p.local_lists =
        d.conn
            .query_row("SELECT count(*) FROM lists WHERE is_inbox=0", [], |r| {
                r.get(0)
            })?;
    Ok(p)
}

fn validate_connection(d: &Database, workspace_id: &str, device: &str) -> AppResult<()> {
    if d.workspace_id != workspace_id || Ledger::load(d)?.device != device {
        return Err(err("同步连接已变化，请重新检查。"));
    }
    Ok(())
}

// The caller holds Service's gate, including while waiting for the DB mutex.
// Forget only the local transport state. Never scan, flush, or remove remote
// files, even if the directory has gone offline or belongs to another library.
fn disconnect(db: &Shared, cache: &mut Cache, library: &str, device: &str) -> AppResult<()> {
    let d = db_lock(db)?;
    let s = Ledger::load(&d)?;
    if library.is_empty() || device.is_empty() || s.library != library || s.device != device {
        return Err(err("同步连接已变化，请重新检查。"));
    }
    backup::create_backup(&d)
        .map_err(|_| err("断开前备份失败，仍保留同步连接。"))?;
    d.conn.execute("DELETE FROM sync_local WHERE id=1", [])?;
    cache.clear();
    Ok(())
}

#[tauri::command]
pub async fn sync_action(
    app: AppHandle,
    action: String,
    workspace_id: String,
    device: String,
    path: Option<String>,
    library: Option<String>,
    token: Option<String>,
    choice: Option<usize>,
    text: Option<String>,
) -> AppResult<Status> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = crate::startup::available(&app)?;
        let db = &state.db;
        let service = app.state::<Service>();
        let mut gate = service.lock()?;
        // A dialog may outlive a restore or a different connection. All three
        // paths share this gate, so the identity check stays valid through I/O.
        validate_connection(&*db_lock(db)?, &workspace_id, &device)?;
        match action.as_str() {
            "disconnect" => {
                disconnect(db, &mut gate, &library.unwrap_or_default(), &device)?;
                return status(db);
            }
            "connect" => {
                connect_checked(
                    db,
                    folder(&path.unwrap_or_default())?,
                    library.unwrap_or_default(),
                    token.as_deref().unwrap_or_default(),
                )?;
                gate.clear();
            }
            "pause" | "resume" => {
                let d = db_lock(db)?;
                let mut s = Ledger::load(&d)?;
                check(!s.library.is_empty())?;
                s.paused = action == "pause";
                s.save(&d)?;
            }
            "resolve" => {
                db_lock(db)?.atomic(|d| {
                    let mut s = Ledger::load(d)?;
                    s.capture(d, false)?;
                    s.resolve(
                        d,
                        &token.unwrap_or_default(),
                        choice.unwrap_or_default(),
                        text,
                    )
                })?;
            }
            "scan" => gate.clear(),
            _ => return Err(err("未知操作")),
        }
        if tick_checked(db, &mut gate)?.0 || action == "connect" || action == "resolve" {
            refresh(&app);
        }
        status(db)
    })
    .await
    .map_err(|_| err("同步操作未完成。"))?
}

#[cfg(windows)]
fn browse(hwnd: isize) -> windows::core::Result<Option<String>> {
    use windows::{
        Win32::{
            Foundation::{ERROR_CANCELLED, HWND},
            System::Com::*,
            UI::Shell::*,
        },
        core::w,
    };
    // The shell dialog is modal to the main window and lives entirely in a dedicated STA.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let result = (|| {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(
                dialog.GetOptions()?
                    | FOS_PICKFOLDERS
                    | FOS_FORCEFILESYSTEM
                    | FOS_PATHMUSTEXIST
                    | FOS_DONTADDTORECENT,
            )?;
            match crate::db::load_device_prefs()
                .unwrap_or_default()
                .language
                .as_str()
            {
                "en" => dialog.SetTitle(w!("Choose a sync folder for Zhixing"))?,
                "ja" => dialog.SetTitle(w!("知行の同期フォルダーを選択"))?,
                _ => dialog.SetTitle(w!("选择知行同步文件夹"))?,
            }
            if let Err(e) = dialog.Show(Some(HWND(hwnd as _))) {
                if e.code() == ERROR_CANCELLED.to_hresult() {
                    return Ok(None);
                }
                return Err(e);
            }
            let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let s = path.to_string();
            CoTaskMemFree(Some(path.0 as _));
            Ok(Some(s?))
        })();
        CoUninitialize();
        result
    }
}
#[tauri::command]
pub async fn choose_folder(window: tauri::Window) -> AppResult<Option<String>> {
    #[cfg(windows)]
    {
        let h = window.hwnd().map_err(|_| err("窗口不可用"))?.0 as isize;
        tauri::async_runtime::spawn_blocking(move || std::thread::spawn(move || browse(h)).join())
            .await
            .map_err(|_| err("无法打开选择器"))?
            .map_err(|_| err("选择器已关闭"))?
            .map_err(|e| err(&e.to_string()))
    }
    #[cfg(target_os = "linux")]
    {
        let _ = window;
        tauri::async_runtime::spawn_blocking(crate::linux_dialog::directory)
            .await
            .map_err(|_| err("窗口不可用"))?
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = window;
        Err(err("请粘贴路径。"))
    }
}

#[cfg(test)]
#[path = "sync_tests.rs"]
mod tests;
