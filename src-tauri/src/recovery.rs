//! Startup and recovery run before synchronization, automatic backups or reminders.
//! Existing libraries are inspected read-only. A recovery always publishes a new
//! independent profile, never a repaired or reconnected copy at the old path.
use crate::{
    backup,
    db::{self, Database, SCHEMA_VERSION},
    error::{AppError, AppResult},
    paths,
};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{Connection, OpenFlags, ffi};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
};
use uuid::Uuid;

const MISSING_MARKER: &str = "找不到当前资料库的指向文件，已有资料仍保留在本机。";
const MISSING_DB: &str = "找不到当前资料库文件。";
const INVALID: &str = "资料库结构或内容损坏。";
const READ_ONLY: &str = "资料库只读或没有读写权限，请检查文件和目录权限。";
const IO_ERROR: &str = "无法读写资料库，请检查磁盘和目录权限。";
const CHANGED: &str = "资料库或备份已变化，请重新预览。";

fn error(text: &str) -> AppError {
    AppError::Message(text.into())
}

fn explain(e: AppError) -> AppError {
    match e {
        AppError::Sqlite(rusqlite::Error::SqliteFailure(code, _)) => {
            error(match code.extended_code.get() & 0xff {
                ffi::SQLITE_READONLY | ffi::SQLITE_PERM => READ_ONLY,
                ffi::SQLITE_BUSY | ffi::SQLITE_LOCKED => "资料库正在使用中，请稍后重试。",
                ffi::SQLITE_FULL => "资料库所在磁盘空间不足。",
                ffi::SQLITE_IOERR | ffi::SQLITE_CANTOPEN => IO_ERROR,
                _ => INVALID,
            })
        }
        AppError::Io(err) => error(match err.kind() {
            io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => READ_ONLY,
            io::ErrorKind::StorageFull => "资料库所在磁盘空间不足。",
            _ => IO_ERROR,
        }),
        AppError::Sqlite(_) | AppError::Json(_) => error(INVALID),
        e => e,
    }
}

pub(crate) fn require_writable(path: &Path) -> AppResult<()> {
    let info = fs::metadata(path)?;
    // Windows Explorer also sets the read-only attribute on custom folders.
    // Actual directory ACLs are checked by SQLite or by creating the new profile.
    if info.permissions().readonly() && (!cfg!(windows) || info.is_file()) {
        return Err(error(READ_ONLY));
    }
    if info.is_file() {
        if let Some(parent) = path.parent() {
            require_writable(parent)?;
        }
    }
    Ok(())
}

// Do not infer "first use" from a missing marker if there is evidence of an
// earlier profile, an interrupted switch or a locally retained backup.
fn first_use() -> AppResult<bool> {
    let root = paths::data_root()?;
    for entry in fs::read_dir(&root)? {
        let name = entry?.file_name();
        let name = name.to_string_lossy();
        if name.starts_with("current-workspace.")
            || name == "device.json"
            || name.starts_with("main.sqlite3")
        {
            return Ok(false);
        }
        if matches!(name.as_ref(), "profiles" | "backups" | "restore-preview") {
            let path = root.join(name.as_ref());
            if !paths::metadata(&path)?.is_some_and(|d| d.is_dir())
                || fs::read_dir(&path)?.next().transpose()?.is_some()
            {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

fn open(allow_first_use: bool) -> AppResult<Database> {
    (|| {
        if let Some(id) = db::load_workspace_id()? {
            require_writable(&paths::data_root()?)?;
            let database = Database::open_workspace(id, false)?;
            if db::load_workspace_id()?.as_deref() != Some(database.workspace_id.as_str()) {
                return Err(error("资料库已变化，请重新打开知行。"));
            }
            return Ok(database);
        }
        if !allow_first_use || !first_use()? {
            return Err(error(MISSING_MARKER));
        }
        // The pointer must still be absent at publication.
        install(None, &fingerprint(None, true)?)
    })()
    .map_err(explain)
}

pub(crate) fn startup() -> AppResult<Database> {
    open(true)
}

pub(crate) fn retry() -> AppResult<Database> {
    // After an error, creating an empty workspace always needs an explicit choice.
    open(false)
}

// An empty SQLite file also passes integrity_check. Validate the app-specific
// identity and schema before any CREATE TABLE or migration can run.
pub(crate) fn check_metadata(conn: &Connection, expected: Option<&str>) -> AppResult<i32> {
    let value = |key: &str| -> rusqlite::Result<String> {
        conn.query_row("SELECT value FROM meta WHERE key=?1", [key], |r| r.get(0))
    };
    let version = value("schema_version")?
        .parse::<i32>()
        .map_err(|_| error(INVALID))?;
    if version > SCHEMA_VERSION {
        return Err(error("资料库版本较新，请使用更新的知行打开。"));
    }
    if version < 1 {
        return Err(error(INVALID));
    }
    let owner = value("workspace_id")?;
    if !paths::valid_workspace_id(&owner) || expected.is_some_and(|id| id != owner) {
        return Err(error("资料库标识与所在目录不一致。"));
    }
    for table in [
        "meta",
        "lists",
        "tasks",
        "today_selections",
        "reminder_jobs",
        "delivery_log",
    ] {
        if !conn.table_exists(None, table)? {
            return Err(error(INVALID));
        }
    }
    if version == SCHEMA_VERSION {
        for table in [
            "steps",
            "changes",
            "purged",
            "focus_history",
            "sync_local",
            "calendars_local",
        ] {
            if !conn.table_exists(None, table)? {
                return Err(error(INVALID));
            }
        }
    }
    Ok(version)
}

fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut file = OsString::from(path.as_os_str());
    file.push(suffix);
    file.into()
}

// A forced exit mid-write can leave a hot rollback journal. In this one
// case SQLite needs a writable connection just to perform the first read.
// Never do this while scanning recovery choices, or on a backup file.
pub(crate) fn preflight(path: &Path, expected: Option<&str>) -> AppResult<()> {
    match read_database(path, expected) {
        Ok(_) => Ok(()),
        Err(AppError::Sqlite(rusqlite::Error::SqliteFailure(code, _)))
            if expected.is_some()
                && matches!(
                    code.extended_code.get(),
                    ffi::SQLITE_READONLY_ROLLBACK | ffi::SQLITE_READONLY_RECOVERY
                ) =>
        {
            require_writable(path)?;
            let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
            conn.busy_timeout(Duration::from_secs(2))?;
            check_metadata(&conn, expected)?;
            drop(conn);
            read_database(path, expected).map(drop)
        }
        Err(e) => Err(e),
    }
}

pub(crate) fn read_database(path: &Path, expected: Option<&str>) -> AppResult<Connection> {
    let info = paths::metadata(path)?
        .filter(|m| m.is_file())
        .ok_or_else(|| error(MISSING_DB))?;
    if info.len() == 0 {
        return Err(error("当前资料库文件为空。"));
    }
    for suffix in ["-wal", "-shm", "-journal"] {
        if paths::metadata(&sidecar(path, suffix))?.is_some_and(|m| !m.is_file()) {
            return Err(error(INVALID));
        }
    }
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.busy_timeout(Duration::from_secs(2))?;
    conn.execute_batch("BEGIN")?;
    let version = check_metadata(&conn, expected)?;
    // A valid SQLite file can still be missing application columns. Preparing
    // the projections checks the schema without reading any task contents.
    conn.prepare(
        "SELECT id,list_id,title,importance,description,notes,sort_order,progress,
                progress_before_complete,completed_at,created_at,updated_at,deleted_at,revision
         FROM tasks LIMIT 0",
    )?;
    conn.prepare(
        "SELECT id,name,color,icon,sort_order,is_inbox,archived_at,created_at,updated_at,deleted_at
         FROM lists LIMIT 0",
    )?;
    if version == SCHEMA_VERSION {
        conn.prepare(
            "SELECT plan_start,plan_end,due_date,due_time,plan_from,plan_until,remind_at,
                    advance,repeat_rule,previous_id,removed_from FROM tasks LIMIT 0",
        )?;
        conn.prepare(
            "SELECT id,task_id,title,done,sort_order,progress,saved_progress,weight,
                    plan_start,plan_end,plan_from,plan_until FROM steps LIMIT 0",
        )?;
    }
    backup::verify(&conn).map_err(|e| match e {
        AppError::Message(_) => error(INVALID),
        other => other,
    })?;
    Ok(conn)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Candidate {
    pub id: String,
    pub kind: String,
    pub path: String,
    pub created_at: String,
    pub task_count: i64,
    pub trash_count: i64,
    pub list_count: i64,
    pub valid: bool,
    pub problem: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preview {
    pub candidate: Candidate,
    pub titles: Vec<String>,
    pub token: String,
}

struct Source {
    path: PathBuf,
    id: String,
    kind: String,
    created_at: String,
}

impl Source {
    fn read(&self) -> AppResult<Connection> {
        read_database(&self.path, self.id.strip_prefix("workspace:"))
    }

    fn candidate(&self, result: AppResult<&Connection>) -> Candidate {
        let mut item = Candidate {
            id: self.id.clone(),
            kind: self.kind.clone(),
            path: self.path.to_string_lossy().into_owned(),
            created_at: self.created_at.clone(),
            task_count: 0,
            trash_count: 0,
            list_count: 0,
            valid: false,
            problem: String::new(),
        };
        let counts = result.and_then(|conn| {
            Ok(conn.query_row(
                "SELECT count(*) FILTER(WHERE deleted_at IS NULL),
                        count(*) FILTER(WHERE deleted_at IS NOT NULL),
                        (SELECT count(*) FROM lists WHERE deleted_at IS NULL) FROM tasks",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?)
        });
        match counts {
            Ok((tasks, trash, lists)) => {
                item.task_count = tasks;
                item.trash_count = trash;
                item.list_count = lists;
                item.valid = true;
            }
            Err(e) => item.problem = explain(e).to_string(),
        }
        item
    }
}

// Frontend IDs are lookup keys, never paths. Re-enumerate on every request
// to reject new links, moved files and names outside these two directories.
fn sources() -> AppResult<Vec<Source>> {
    let mut entries = Vec::new();
    for folder in ["profiles", "backups"] {
        let parent = paths::data_root()?.join(folder);
        let Some(info) = paths::metadata(&parent)? else {
            continue;
        };
        if !info.is_dir() {
            continue;
        }
        for entry in fs::read_dir(parent)? {
            let entry = entry?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let path = entry.path();
            if folder == "profiles" && paths::valid_workspace_id(&name) {
                if !matches!(paths::metadata(&path), Ok(Some(m)) if m.is_dir()) {
                    continue;
                }
                let path = path.join("main.sqlite3");
                let at = paths::metadata(&path)
                    .ok()
                    .flatten()
                    .and_then(|m| m.modified().ok())
                    .unwrap_or(UNIX_EPOCH);
                entries.push(Source {
                    id: format!("workspace:{name}"),
                    kind: "workspace".into(),
                    path,
                    created_at: DateTime::<Utc>::from(at)
                        .to_rfc3339_opts(SecondsFormat::Millis, true),
                });
            } else if folder == "backups"
                && let Some((kind, created_at)) = backup::backup_identity(&path)
                && matches!(paths::metadata(&path), Ok(Some(m)) if m.is_file())
            {
                entries.push(Source {
                    id: format!("backup:{name}"),
                    kind,
                    path,
                    created_at,
                });
            }
        }
    }
    entries.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(a.id.cmp(&b.id)));
    Ok(entries)
}

fn find(id: &str) -> AppResult<Source> {
    sources()?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| error("找不到所选资料库或备份，请刷新列表。"))
}

pub(crate) fn candidates() -> AppResult<Vec<Candidate>> {
    Ok(sources()
        .map_err(explain)?
        .into_iter()
        .map(|source| match source.read() {
            Ok(conn) => source.candidate(Ok(&conn)),
            Err(e) => source.candidate(Err(e)),
        })
        .collect())
}

// Hash the persistent SQLite content, including pending WAL frames. The -shm
// file contains transient reader locks which change during a read-only preview.
fn add_file(hash: &mut Sha256, path: &Path) -> AppResult<()> {
    let Some(info) = paths::metadata(path)? else {
        hash.update([0]);
        return Ok(());
    };
    if !info.is_file() {
        return Err(error(IO_ERROR));
    }
    hash.update([1]);
    hash.update(info.len().to_le_bytes());
    let mut file = File::open(path)?;
    let mut buffer = [0u8; 32768];
    loop {
        let bytes = file.read(&mut buffer)?;
        if bytes == 0 {
            break;
        }
        hash.update(&buffer[..bytes]);
    }
    Ok(())
}

fn fingerprint(source: Option<&Source>, first: bool) -> AppResult<String> {
    let mut hash = Sha256::new();
    let marker = paths::current_workspace_path()?;
    if first && paths::metadata(&marker)?.is_some() {
        return Err(error(CHANGED));
    }
    add_file(&mut hash, &marker)?;
    if let Some(source) = source {
        hash.update(source.id.as_bytes());
        add_file(&mut hash, &source.path)?;
        add_file(&mut hash, &sidecar(&source.path, "-wal"))?;
        add_file(&mut hash, &sidecar(&source.path, "-journal"))?;
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

pub(crate) fn preview(id: &str) -> AppResult<Preview> {
    (|| {
        let source = find(id)?;
        let token = fingerprint(Some(&source), false)?;
        let reader = source.read()?;
        let candidate = source.candidate(Ok(&reader));
        if !candidate.valid {
            return Err(error(&candidate.problem));
        }
        let mut query = reader.prepare(
            "SELECT title FROM tasks WHERE deleted_at IS NULL ORDER BY created_at, id LIMIT 20",
        )?;
        let titles = query
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if token != fingerprint(Some(&source), false)? {
            return Err(error(CHANGED));
        }
        Ok(Preview {
            candidate,
            titles,
            token,
        })
    })()
    .map_err(explain)
}

// A failed attempt can remove only known files in its own fresh directory.
struct Stage {
    id: String,
    dir: PathBuf,
    committed: bool,
}

impl Stage {
    fn new() -> AppResult<Self> {
        let root = paths::data_root()?;
        require_writable(&root)?;
        let parent = paths::profiles_dir()?;
        paths::private_dir(&parent, true)?;
        require_writable(&parent)?;
        let id = Uuid::new_v4().to_string();
        let dir = parent.join(&id);
        paths::private_dir(&dir, false)?;
        Ok(Self {
            id,
            dir,
            committed: false,
        })
    }

    fn preserve_marker(&self) -> AppResult<()> {
        let path = paths::current_workspace_path()?;
        if paths::metadata(&path)?.is_some() {
            require_writable(&path)?;
            let mut src = File::open(path)?;
            let mut dst = paths::new_private_file(&self.dir.join("previous-workspace.json"))?;
            io::copy(&mut src, &mut dst)?;
            dst.sync_all()?;
        }
        Ok(())
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        if self.committed {
            return;
        }
        for name in [
            "main.sqlite3",
            "main.sqlite3-journal",
            "main.sqlite3-shm",
            "main.sqlite3-wal",
            "previous-workspace.json",
        ] {
            let _ = fs::remove_file(self.dir.join(name));
        }
        let _ = fs::remove_dir(&self.dir);
    }
}

fn install(source: Option<&Source>, token: &str) -> AppResult<Database> {
    let check = || {
        if fingerprint(source, false)? != token {
            return Err(error(CHANGED));
        }
        Ok(())
    };
    check()?;
    let reader = source.map(Source::read).transpose()?;
    let mut stage = Stage::new()?;
    let replacement = if let Some(conn) = &reader {
        let path = stage.dir.join("main.sqlite3");
        paths::new_private_file(&path)?;
        let mut copy = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        backup::copy_db(conn, &mut copy)?;
        drop(copy);
        // Migrate only the new copy and detach sync before it can become active.
        Database::open_workspace(stage.id.clone(), true)?
    } else {
        Database::initialize_empty(stage.id.clone())?
    };
    check_metadata(&replacement.conn, Some(&stage.id))?;
    backup::verify(&replacement.conn)?;
    stage.preserve_marker()?;
    db::save_workspace_id(&stage.id, check)?;
    stage.committed = true;
    Ok(replacement)
}

pub(crate) fn recover(id: &str, token: &str) -> AppResult<Database> {
    find(id)
        .and_then(|source| install(Some(&source), token))
        .map_err(explain)
}

pub(crate) fn create_empty() -> AppResult<Database> {
    fingerprint(None, false)
        .and_then(|token| install(None, &token))
        .map_err(explain)
}

#[cfg(test)]
#[path = "recovery_tests.rs"]
mod tests;
