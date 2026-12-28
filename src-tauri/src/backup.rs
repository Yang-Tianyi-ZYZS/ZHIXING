//! Backup files are immutable snapshots. Restoring a snapshot always creates a
//! separate workspace, never overwrites an active database or resumes replication.
use crate::{
    db::{DB_BUSY_TIMEOUT, Database, SCHEMA_VERSION},
    error::{AppError, AppResult},
    paths,
};
use chrono::{DateTime, Local, NaiveDateTime, SecondsFormat, Utc};
use rusqlite::{
    Connection, OpenFlags,
    backup::{Backup, StepResult},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, TryLockError},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub created_at: String,
    pub kind: String,
    pub task_count: i64,
    pub trash_count: i64,
    pub list_count: i64,
    pub schema_version: i32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreview {
    pub backup_path: String,
    pub task_count: i64,
    pub trash_count: i64,
    pub list_count: i64,
    pub titles: Vec<String>,
    pub token: String,
    #[cfg(test)]
    #[serde(skip)]
    pub isolated_dir: String,
    #[serde(skip)]
    _copy: StagedCopy,
}

fn err(msg: &str) -> AppError {
    AppError::Message(msg.to_owned())
}

const RESTORE_LOCK_WAIT: Duration = Duration::from_millis(1500);
const SNAPSHOT_BUSY_WAIT: Duration = Duration::from_millis(350);
const OCCUPIED: &str = "资料库或同步正在忙，未切换资料库，请稍后重试。";

// The process mutex does not detect exclusive locks held by other SQLite
// connections. Fail fast on contention during preview/restore and always
// restore the normal write timeout before returning the connection to the app.
fn while_restoring<T>(
    db: &mut Database,
    operation: impl FnOnce(&mut Database) -> AppResult<T>,
) -> AppResult<T> {
    db.conn.busy_timeout(SNAPSHOT_BUSY_WAIT)?;
    let result = operation(db);
    // The operation may already have published the new database. A timeout
    // reset must never turn a committed switch into a failed restore response.
    if db.conn.busy_timeout(DB_BUSY_TIMEOUT).is_err() {
        eprintln!("[restore] failed to reset database lock timeout");
    }
    result.map_err(|e| match e {
        e if e.is_database_busy() => err(OCCUPIED),
        other => other,
    })
}

fn read_only(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.busy_timeout(SNAPSHOT_BUSY_WAIT)?;
    Ok(conn)
}

pub(crate) fn verify(conn: &Connection) -> AppResult<()> {
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    let invalid: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)",
        [],
        |r| r.get(0),
    )?;
    if integrity != "ok" || invalid {
        return Err(err("备份完整性检查失败。"));
    }
    conn.query_row("SELECT COUNT(*) FROM tasks", [], |_| Ok(()))?;
    conn.query_row("SELECT COUNT(*) FROM lists", [], |_| Ok(()))?;
    if conn.table_exists(None, "calendars_local")? {
        crate::calendars::read_calendars(conn)?;
    }
    Ok(())
}

// 0.5.x stored both manual and pre-operation backups as daily-<timestamp>.
// Treat all of those as protected legacy backups, even when they are years old.
struct SnapshotName {
    kind: String,
    created: DateTime<Utc>,
    owner: Option<String>,
}

fn snapshot_name(path: &Path) -> Option<SnapshotName> {
    if path.extension()?.to_str()? != "sqlite3" {
        return None;
    }
    let (kind, tail) = path.file_stem()?.to_str()?.split_once('-')?;
    let mut parts = tail.split('.');
    let stamp = parts.next()?;
    let created = NaiveDateTime::parse_from_str(stamp, "%Y-%m-%dT%H%M%S%3fZ")
        .ok()?
        .and_utc();
    let (kind, owner) = match (parts.next(), parts.next(), parts.next()) {
        (None, None, None) if matches!(kind, "daily" | "manual") => ("legacy", None),
        (Some(profile), Some(id), None)
            if matches!(
                kind,
                "manual" | "daily" | "weekly" | "event" | "upgrade" | "restore"
            ) && Uuid::parse_str(profile).is_ok()
                && Uuid::parse_str(id).is_ok() =>
        {
            (kind, Some(profile.to_string()))
        }
        _ => return None,
    };
    Some(SnapshotName {
        kind: kind.to_string(),
        created,
        owner,
    })
}

pub(crate) fn backup_identity(path: &Path) -> Option<(String, String)> {
    let x = snapshot_name(path)?;
    Some((
        x.kind,
        x.created.to_rfc3339_opts(SecondsFormat::Millis, true),
    ))
}

fn inspect(path: &Path, name: SnapshotName) -> AppResult<BackupInfo> {
    let conn = read_only(path)?;
    let task_count = conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let list_count = conn.query_row(
        "SELECT COUNT(*) FROM lists WHERE deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let schema_version = conn.query_row(
        "SELECT CAST(value AS INTEGER) FROM meta WHERE key='schema_version'",
        [],
        |r| r.get(0),
    )?;
    Ok(BackupInfo {
        trash_count: conn.query_row(
            "SELECT COUNT(*) FROM tasks WHERE deleted_at IS NOT NULL",
            [],
            |r| r.get(0),
        )?,
        path: path.to_string_lossy().into_owned(),
        created_at: name.created.to_rfc3339_opts(SecondsFormat::Millis, true),
        kind: name.kind,
        task_count,
        list_count,
        schema_version,
    })
}

pub fn list_backups() -> AppResult<Vec<BackupInfo>> {
    let mut items = Vec::new();
    for entry in fs::read_dir(paths::backups_dir()?)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_file()
            && let Some(name) = snapshot_name(&path)
            && let Ok(info) = inspect(&path, name)
        {
            items.push(info);
        }
    }
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(items)
}

const DEFAULT_RETENTION_DAYS: u16 = 7;

fn validate_retention(days: u16) -> AppResult<u16> {
    if !(1..=3650).contains(&days) {
        return Err(err("请输入 1 到 3650 之间的整数。"));
    }
    Ok(days)
}

#[derive(Debug, PartialEq, Serialize)]
pub struct BackupRetention {
    days: u16,
    enabled: bool,
}

// Serialize changes with the actual rotation. Once disabling has succeeded,
// no background worker can finish deleting files under a stale policy.
fn retention_lock() -> AppResult<MutexGuard<'static, ()>> {
    static RETENTION: Mutex<()> = Mutex::new(());
    RETENTION.lock().map_err(|_| err("设置保存失败。"))
}

#[tauri::command]
pub fn get_backup_retention() -> AppResult<Option<BackupRetention>> {
    let prefs = crate::db::load_device_prefs()?;
    let disabled = prefs.disabled_backup_retention_days;
    disabled
        .or(prefs.backup_retention_days)
        .map(validate_retention)
        .transpose()
        .map(|days| days.map(|days| BackupRetention { days, enabled: disabled.is_none() }))
}

#[tauri::command]
pub fn set_backup_retention(days: u16, enabled: bool, confirmed: bool) -> AppResult<BackupRetention> {
    let days = validate_retention(days)?;
    let _guard = retention_lock()?;
    if enabled && !confirmed && get_backup_retention()?.is_none_or(|old| !old.enabled || days < old.days) {
        return Err(err("请先确认自动备份清理范围。"));
    }
    crate::db::update_device_prefs(|prefs| {
        prefs.backup_retention_days = enabled.then_some(days);
        prefs.disabled_backup_retention_days = (!enabled).then_some(days);
    })?;
    Ok(BackupRetention { days, enabled })
}

// run_to_completion retries SQLITE_BUSY and SQLITE_LOCKED forever. Limit only
// stalled copies so a large database making progress is still allowed to finish.
pub(crate) fn copy_db(source: &Connection, dest: &mut Connection) -> AppResult<()> {
    copy_with_limit(source, dest, Duration::from_secs(5))
}

fn copy_with_limit(source: &Connection, dest: &mut Connection, stall: Duration) -> AppResult<()> {
    let job = Backup::new(source, dest)?;
    let mut remaining = i32::MAX;
    let mut last_progress = Instant::now();
    loop {
        match job.step(128)? {
            StepResult::Done => return Ok(()),
            StepResult::More if job.progress().remaining < remaining => {
                remaining = job.progress().remaining;
                last_progress = Instant::now();
                continue;
            }
            _ if last_progress.elapsed() >= stall => {
                return Err(err(
                    "资料库持续被占用，复制已停止，请关闭其他写入程序后重试。",
                ));
            }
            _ => std::thread::sleep(Duration::from_millis(20)),
        }
    }
}

fn save(db: &Database, kind: &str, now: DateTime<Utc>) -> AppResult<BackupInfo> {
    let dir = paths::backups_dir()?;
    let id = Uuid::new_v4();
    let stamp = now.format("%Y-%m-%dT%H%M%S%3fZ");
    let path = dir.join(format!("{kind}-{stamp}.{}.{id}.sqlite3", db.workspace_id));
    let name = snapshot_name(&path).ok_or_else(|| err("无法识别备份名称。"))?;
    let temp = dir.join(format!("tmp-{id}.sqlite3"));
    let result = (|| -> AppResult<()> {
        paths::new_private_file(&temp)?;
        let mut dest = Connection::open_with_flags(&temp, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        copy_db(&db.conn, &mut dest)?;
        verify(&dest)?;
        drop(dest);
        fs::rename(&temp, &path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result?;
    inspect(&path, name)
}

pub fn create_manual_backup(db: &Database) -> AppResult<BackupInfo> {
    save(db, "manual", Utc::now())
}

pub fn create_backup(db: &Database) -> AppResult<BackupInfo> {
    save(db, "event", Utc::now())
}

pub fn before_upgrade(db: &Database) -> AppResult<()> {
    save(db, "upgrade", Utc::now()).map_err(|_| err("升级前备份失败，未升级资料库。"))?;
    Ok(())
}

fn periodic(db: &Database, now: DateTime<Utc>) -> AppResult<()> {
    let dir = paths::backups_dir()?;
    let today = now.with_timezone(&Local).date_naive();
    let mut history = Vec::new();
    let mut has_automatic = false;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_file()
            && let Some(name) = snapshot_name(&path)
            && matches!(name.kind.as_str(), "daily" | "weekly" | "event")
        {
            has_automatic = true;
            if name.owner.as_deref() != Some(db.workspace_id.as_str()) {
                continue;
            }
            let day = name.created.with_timezone(&Local).date_naive();
            if name.kind == "daily" && day == today {
                return Ok(());
            }
            history.push((day, path));
        }
    }
    // Previously the first daily backup each week was copied twice. Keep the
    // existing weekly files under the same age policy without duplicating new ones.
    save(db, "daily", now)?;
    // Only prune after the new snapshot passes verification and is published.
    // A damaged preferences file must not shorten retention to the default.
    let _guard = retention_lock()?;
    let Some(policy) = get_backup_retention()? else {
        // No old automatic files anywhere on the device: start a fresh policy.
        // Otherwise keep all history until the user approves it in Settings.
        if !has_automatic {
            crate::db::update_device_prefs(|prefs| {
                prefs.backup_retention_days.get_or_insert(DEFAULT_RETENTION_DAYS);
            })?;
        }
        return Ok(());
    };
    if !policy.enabled {
        return Ok(());
    }
    for (day, path) in history {
        if (today - day).num_days() >= i64::from(policy.days)
            && let Err(e) = fs::remove_file(path)
        {
            eprintln!("[backup] could not remove an expired snapshot: {e}");
        }
    }
    Ok(())
}

pub fn start(db: Arc<Mutex<Database>>) {
    let shared = Arc::downgrade(&db);
    std::thread::spawn(move || {
        while let Some(current) = shared.upgrade() {
            let Ok(db) = current.lock() else { break };
            if let Err(e) = periodic(&db, Utc::now()) {
                eprintln!("自动备份失败：{e}");
            }
            drop(db);
            drop(current);
            std::thread::sleep(Duration::from_secs(1800));
        }
    });
}

// Only accept ordinary, recognised files directly inside the local backup directory.
// A preview and a restore each copy and hash the exact bytes they will consume.
#[derive(Debug)]
struct StagedCopy {
    id: String,
    dir: PathBuf,
    hash: String,
    committed: bool,
}

impl Drop for StagedCopy {
    fn drop(&mut self) {
        if self.committed {
            return;
        }
        for file in [
            "main.sqlite3",
            "main.sqlite3-journal",
            "main.sqlite3-shm",
            "main.sqlite3-wal",
        ] {
            let _ = fs::remove_file(self.dir.join(file));
        }
        let _ = fs::remove_dir(&self.dir);
    }
}

impl StagedCopy {
    fn new(source: &Path, preview: bool) -> AppResult<Self> {
        let backups = paths::backups_dir()?;
        if source.parent() != Some(backups.as_path())
            || snapshot_name(source).is_none()
            || !source.symlink_metadata()?.file_type().is_file()
        {
            return Err(err("请选择本机备份列表中的文件。"));
        }
        let id = Uuid::new_v4().to_string();
        let parent = paths::data_root()?.join(if preview {
            "restore-preview"
        } else {
            "profiles"
        });
        paths::metadata(&parent)?;
        paths::private_dir(&parent, true)?;
        let dir = parent.join(&id);
        paths::private_dir(&dir, false)?;
        let mut stage = Self {
            id,
            dir,
            hash: String::new(),
            committed: false,
        };
        let mut reader = File::open(source)?;
        let mut writer = paths::new_private_file(&stage.path())?;
        let mut buffer = [0u8; 32768];
        let mut digest = Sha256::new();
        loop {
            let count = reader.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            digest.update(&buffer[..count]);
            writer.write_all(&buffer[..count])?;
        }
        writer.sync_all()?;
        drop(writer);
        stage.hash = digest
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let conn = read_only(&stage.path())?;
        verify(&conn)?;
        Ok(stage)
    }

    fn path(&self) -> PathBuf {
        self.dir.join("main.sqlite3")
    }
}

pub fn restore_to_isolated(backup_path: &str) -> AppResult<RestorePreview> {
    let source = Path::new(backup_path);
    let copy = StagedCopy::new(source, true)?;
    let name = snapshot_name(source).ok_or_else(|| err("无法识别备份名称。"))?;
    let info = inspect(&copy.path(), name)?;
    if info.schema_version > SCHEMA_VERSION {
        return Err(err("资料库版本较新，请使用更新的知行打开。"));
    }
    let conn = Connection::open_with_flags(copy.path(), OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    if conn.table_exists(None, "sync_local")? {
        conn.execute("DELETE FROM sync_local", [])?;
    }
    let mut stmt = conn.prepare(
        "SELECT title FROM tasks WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 20",
    )?;
    let titles = stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(RestorePreview {
        backup_path: backup_path.to_string(),
        task_count: info.task_count,
        trash_count: info.trash_count,
        list_count: info.list_count,
        titles,
        token: copy.hash.clone(),
        #[cfg(test)]
        isolated_dir: copy.dir.to_string_lossy().into_owned(),
        _copy: copy,
    })
}

// Detect edits, incoming sync and workspace changes between preview and confirmation.
fn stamp(db: &Database, hash: &str) -> AppResult<String> {
    let changes: i64 = db
        .conn
        .query_row("SELECT total_changes()", [], |row| row.get(0))?;
    let external: i64 = db
        .conn
        .query_row("PRAGMA data_version", [], |row| row.get(0))?;
    Ok(format!("{}:{changes}:{external}:{hash}", db.workspace_id))
}

fn preview(db: &Database, path: &str) -> AppResult<RestorePreview> {
    let mut result = restore_to_isolated(path)?;
    result.token = stamp(db, &result.token)?;
    Ok(result)
}

#[cfg(test)]
fn restore(db: &mut Database, path: &str, token: &str) -> AppResult<()> {
    restore_with_progress(db, path, token, |_| {})
}

fn restore_with_progress(
    db: &mut Database,
    path: &str,
    token: &str,
    progress: impl Fn(&'static str),
) -> AppResult<()> {
    progress("checking");
    let mut stage = StagedCopy::new(Path::new(path), false)?;
    // A scheduler callback may still be delivering an alert outside the DB lock.
    // Let it finish on its original connection before permitting a switch.
    let delivering: bool = db.conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM reminder_jobs WHERE status='claimed' AND kind LIKE 'task:%')",
        [],
        |r| r.get(0),
    )?;
    if delivering || stamp(db, &stage.hash)? != token {
        return Err(err("备份或本机数据已变化，请重新预览。"));
    }
    progress("preparing");
    let replacement = Database::open_workspace(stage.id.clone(), true)?;
    verify(&replacement.conn)?;
    progress("saving");
    save(db, "restore", Utc::now()).map_err(|_| err("恢复前备份失败，未切换资料库。"))?;
    if stamp(db, &stage.hash)? != token {
        return Err(err("备份或本机数据已变化，请重新预览。"));
    }
    progress("switching");
    db.activate(replacement)?;
    stage.committed = true;
    Ok(())
}

pub(crate) fn wait_for_lock<T>(
    mutex: &Mutex<T>,
    deadline: Instant,
) -> AppResult<MutexGuard<'_, T>> {
    loop {
        match mutex.try_lock() {
            Ok(guard) => return Ok(guard),
            Err(TryLockError::WouldBlock) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => return Err(err(OCCUPIED)),
        }
    }
}

#[tauri::command]
pub async fn restore_backup_isolated(
    app: tauri::AppHandle,
    backup_path: String,
) -> AppResult<RestorePreview> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = crate::startup::available(&app)?;
        let mut db = wait_for_lock(&state.db, Instant::now() + RESTORE_LOCK_WAIT)?;
        while_restoring(&mut db, |db| preview(db, &backup_path))
    })
    .await
    .map_err(|_| err("无法预览备份。"))?
}

#[tauri::command]
pub async fn restore_backup(
    app: tauri::AppHandle,
    backup_path: String,
    token: String,
) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let progress = |phase: &'static str| {
            eprintln!("[restore] {phase} +{}ms", started.elapsed().as_millis());
            let _ = app.emit("restore-progress", phase);
        };
        progress("waiting");
        let state = crate::startup::available(&app)?;
        let service = app.state::<crate::sync::Service>();
        // The sync scanner briefly releases the DB mutex during file operations.
        // Quiesce it first, in the same lock order used by purges and sync commands.
        let deadline = started + RESTORE_LOCK_WAIT;
        let mut cache = service.lock_for_restore(deadline)?;
        let mut db = wait_for_lock(&state.db, deadline)?;
        while_restoring(&mut db, |db| {
            restore_with_progress(db, &backup_path, &token, progress)
        })?;
        let id = db.workspace_id.clone();
        cache.clear();
        drop(db);
        drop(cache);
        state.reminder.wake();
        progress("ready");
        Ok(id)
    })
    .await
    .map_err(|_| err("无法完成恢复，请重试。"))?
}

#[cfg(test)]
#[path = "backup_tests.rs"]
mod tests;
