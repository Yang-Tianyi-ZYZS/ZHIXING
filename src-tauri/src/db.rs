use std::fs;
use std::path::PathBuf;

use chrono::{SecondsFormat, Utc};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::clock;
use crate::error::{AppError, AppResult};
use crate::{paths, recovery};

pub(crate) const SCHEMA_VERSION: i32 = 7;
pub(crate) const DB_BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
const INBOX_NAME: &str = "收集箱";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePrefs {
    pub close_hint_acknowledged: bool,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub language: String,
    #[serde(default = "hide_titles_by_default")]
    pub hide_notification_titles: bool,
    // Older installations need confirmation before applying the age limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_retention_days: Option<u16>,
    // Keep the last chosen period out of the active field while cleanup is off.
    // Earlier builds see no active policy and preserve the existing history.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled_backup_retention_days: Option<u16>,
}

fn hide_titles_by_default() -> bool {
    true
}

fn default_theme() -> String {
    "sky".into()
}

fn default_mode() -> String {
    "system".into()
}

impl DevicePrefs {
    pub fn ui_language(&self) -> &str {
        if self.language == "system" { crate::regional::language() } else { &self.language }
    }
}

impl Default for DevicePrefs {
    fn default() -> Self {
        Self {
            close_hint_acknowledged: false,
            theme: default_theme(),
            mode: default_mode(),
            language: "system".into(),
            hide_notification_titles: true,
            backup_retention_days: None,
            disabled_backup_retention_days: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CurrentWorkspace {
    workspace_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapInfo {
    pub workspace_id: String,
    pub timezone: String,
    pub today: String,
    pub inbox_id: String,
    pub sqlite_version: String,
    pub schema_version: i32,
    pub close_hint_acknowledged: bool,
    pub db_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: String,
    pub list_id: String,
    pub list_name: String,
    pub title: String,
    pub completed: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderJob {
    pub id: String,
    pub kind: String,
    pub task_id: Option<String>,
    pub title: String,
    pub fire_at: String,
    pub status: String,
}

pub struct Database {
    pub(crate) conn: Connection,
    pub(crate) workspace_id: String,
    pub(crate) timezone: String,
    pub(crate) inbox_id: String,
    pub(crate) db_path: PathBuf,
}

impl Database {
    pub fn open() -> AppResult<Self> {
        recovery::startup()
    }

    // Existing files are never opened with CREATE. Only a staged recovery copy
    // may acquire a different workspace ID from the one in its metadata.
    pub(crate) fn open_workspace(workspace_id: String, restoring: bool) -> AppResult<Self> {
        let db_path = paths::database_path(&workspace_id)?;
        let expected = (!restoring).then_some(workspace_id.as_str());
        recovery::preflight(&db_path, expected)?;
        recovery::require_writable(&db_path)?;
        #[cfg(target_os = "linux")]
        paths::restrict_existing(&db_path, false)?;
        let conn = Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let version = recovery::check_metadata(&conn, expected)?;
        Self::initialize(workspace_id, db_path, conn, Some(version), restoring)
    }

    // Called only in a directory newly reserved by the caller.
    pub(crate) fn initialize_empty(workspace_id: String) -> AppResult<Self> {
        let db_path = paths::database_path(&workspace_id)?;
        paths::new_private_file(&db_path)?;
        let conn = Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        Self::initialize(workspace_id, db_path, conn, None, false)
    }

    fn initialize(
        workspace_id: String,
        db_path: PathBuf,
        conn: Connection,
        version: Option<i32>,
        restoring: bool,
    ) -> AppResult<Self> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(DB_BUSY_TIMEOUT)?;

        let mut db = Self {
            conn,
            workspace_id,
            timezone: String::new(),
            inbox_id: String::new(),
            db_path,
        };
        if !restoring && version.is_some_and(|v| v < SCHEMA_VERSION) {
            crate::backup::before_upgrade(&db)?;
        }
        db.atomic(|db| {
            if let Some(v) = version {
                let expected = (!restoring).then_some(db.workspace_id.as_str());
                if recovery::check_metadata(&db.conn, expected)? != v {
                    return Err(AppError::Message("资料库已变化，请重新打开知行。".into()));
                }
            }
            db.migrate()?;
            if restoring {
                db.conn.execute_batch(
                    "DELETE FROM sync_local;
                     DELETE FROM reminder_jobs WHERE kind='test';",
                )?;
                // Historical notifications belong in the reminder centre. Do not
                // fire them a second time, even within the normal dispatch window.
                db.conn.execute(
                    "UPDATE reminder_jobs SET status='missed'
                     WHERE status='pending' AND kind LIKE 'task:%' AND fire_at<=?1",
                    [now_utc()],
                )?;
            }
            db.ensure_workspace()
        })?;
        Ok(db)
    }

    pub(crate) fn activate(&mut self, replacement: Database) -> AppResult<()> {
        save_workspace_id(&replacement.workspace_id, || {
            if load_workspace_id()?.as_deref() != Some(self.workspace_id.as_str()) {
                return Err(AppError::Message("资料库已变化，请重新打开知行。".into()));
            }
            Ok(())
        })?;
        *self = replacement;
        Ok(())
    }

    pub fn sqlite_version(&self) -> AppResult<String> {
        let version: String = self
            .conn
            .query_row("SELECT sqlite_version()", [], |row| row.get(0))?;
        Ok(version)
    }

    pub fn bootstrap(&self) -> AppResult<BootstrapInfo> {
        Ok(BootstrapInfo {
            workspace_id: self.workspace_id.clone(),
            timezone: self.timezone.clone(),
            today: today_key(),
            inbox_id: self.inbox_id.clone(),
            sqlite_version: self.sqlite_version()?,
            schema_version: SCHEMA_VERSION,
            // Device preferences are independent of the task database. Leave a
            // damaged settings file intact and use the default for this session.
            close_hint_acknowledged: load_device_prefs().unwrap_or_default().close_hint_acknowledged,
            db_path: self.db_path.to_string_lossy().to_string(),
        })
    }

    pub fn list_today_tasks(&self) -> AppResult<Vec<TaskItem>> {
        let today = today_key();
        let mut stmt = self.conn.prepare(
            "SELECT t.id, t.list_id, l.name, t.title, t.completed_at, t.created_at
             FROM tasks t
             JOIN lists l ON l.id = t.list_id
             JOIN today_selections s ON s.task_id = t.id
             WHERE s.date = ?1
               AND s.selected = 1
               AND t.deleted_at IS NULL
               AND t.completed_at IS NULL
             ORDER BY t.sort_order ASC, t.created_at ASC, t.id ASC",
        )?;
        let rows = stmt.query_map(params![today], |row| {
            let completed_at: Option<String> = row.get(4)?;
            Ok(TaskItem {
                id: row.get(0)?,
                list_id: row.get(1)?,
                list_name: row.get(2)?,
                title: row.get(3)?,
                completed: completed_at.is_some(),
                created_at: row.get(5)?,
            })
        })?;
        let mut tasks = Vec::new();
        for row in rows {
            tasks.push(row?);
        }
        Ok(tasks)
    }

    pub fn create_today_task(&mut self, raw_title: &str) -> AppResult<TaskItem> {
        let title = raw_title.trim();
        if title.is_empty() {
            return Err(AppError::Message("请输入任务名称。".into()));
        }
        if title.chars().count() > 300 {
            return Err(AppError::Message("任务名称不能超过 300 个字符。".into()));
        }

        let id = Uuid::new_v4().to_string();
        let now = now_utc();
        let today = today_key();
        let sort_order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM tasks WHERE list_id = ?1 AND deleted_at IS NULL",
            params![self.inbox_id],
            |row| row.get(0),
        )?;

        let tx = self.conn.transaction()?;
        tx.execute(
            "INSERT INTO tasks (
                id, list_id, title, importance, description, notes, sort_order,
                progress, created_at, updated_at, revision
             ) VALUES (?1, ?2, ?3, 1, '', '', ?4, 0, ?5, ?5, 1)",
            params![id, self.inbox_id, title, sort_order, now],
        )?;
        tx.execute(
            "INSERT INTO today_selections (task_id, date, selected) VALUES (?1, ?2, 1)",
            params![id, today],
        )?;
        tx.commit()?;

        Ok(TaskItem {
            id,
            list_id: self.inbox_id.clone(),
            list_name: INBOX_NAME.to_string(),
            title: title.to_string(),
            completed: false,
            created_at: now,
        })
    }

    pub fn complete_task(&mut self, task_id: &str) -> AppResult<()> {
        self.patch_task(
            task_id,
            crate::m1::TaskPatch {
                progress: Some(100),
                ..Default::default()
            },
        )
        .map(|_| ())
    }

    pub fn schedule_test_reminder(&mut self, delay_seconds: i64) -> AppResult<ReminderJob> {
        if delay_seconds < 5 || delay_seconds > 3600 {
            return Err(AppError::Message(
                "测试提醒间隔需在 5 秒到 60 分钟之间。".into(),
            ));
        }
        let id = Uuid::new_v4().to_string();
        let fire_at = (Utc::now() + chrono::Duration::seconds(delay_seconds))
            .to_rfc3339_opts(SecondsFormat::Millis, true);
        let now = now_utc();
        self.conn.execute(
            "UPDATE reminder_jobs SET status = 'cancelled' WHERE kind = 'test' AND status = 'pending'",
            [],
        )?;
        self.conn.execute(
            "INSERT INTO reminder_jobs (id, kind, title, fire_at, status, created_at)
             VALUES (?1, 'test', ?2, ?3, 'pending', ?4)",
            params![id, "1 分钟测试提醒", fire_at, now],
        )?;
        Ok(ReminderJob {
            id,
            kind: "test".into(),
            task_id: None,
            title: "1 分钟测试提醒".into(),
            fire_at,
            status: "pending".into(),
        })
    }

    pub fn due_pending_jobs(&self) -> AppResult<Vec<ReminderJob>> {
        let now = now_utc();
        let mut stmt = self.conn.prepare(
            "SELECT id, kind, title, fire_at, status
             FROM reminder_jobs
             WHERE status = 'pending' AND fire_at <= ?1
             ORDER BY fire_at ASC, id ASC",
        )?;
        let rows = stmt.query_map(params![now], |row| {
            let kind: String = row.get(1)?;
            Ok(ReminderJob {
                id: row.get(0)?,
                task_id: kind.strip_prefix("task:").map(str::to_owned),
                kind,
                title: row.get(2)?,
                fire_at: row.get(3)?,
                status: row.get(4)?,
            })
        })?;
        let mut jobs = Vec::new();
        for row in rows {
            jobs.push(row?);
        }
        Ok(jobs)
    }

    pub fn claim_job(&mut self, job_id: &str) -> AppResult<bool> {
        let unique_key = format!("job:{job_id}");
        let tx = self.conn.transaction()?;
        let status: Option<String> = tx
            .query_row(
                "SELECT status FROM reminder_jobs WHERE id = ?1",
                params![job_id],
                |row| row.get(0),
            )
            .optional()?;
        if status.as_deref() != Some("pending") {
            return Ok(false);
        }
        tx.execute(
            "UPDATE reminder_jobs SET status = 'claimed' WHERE id = ?1 AND status = 'pending'",
            params![job_id],
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO delivery_log (unique_key, status, attempts, updated_at)
             VALUES (?1, 'claimed', 0, ?2)",
            params![unique_key, now_utc()],
        )?;
        tx.commit()?;
        Ok(true)
    }

    pub fn mark_job_result(
        &mut self,
        job_id: &str,
        ok: bool,
        error: Option<&str>,
    ) -> AppResult<()> {
        let unique_key = format!("job:{job_id}");
        let status = if ok { "sent" } else { "failed" };
        let now = now_utc();
        let tx = self.conn.transaction()?;
        tx.execute(
            "UPDATE reminder_jobs SET status = ?1 WHERE id = ?2",
            params![status, job_id],
        )?;
        tx.execute(
            "UPDATE delivery_log
             SET status = ?1, last_error = ?2, updated_at = ?3,
                 attempts = CASE WHEN attempts < 1 THEN 1 ELSE attempts END
             WHERE unique_key = ?4",
            params![status, error, now, unique_key],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn pending_test_reminder(&self) -> AppResult<Option<ReminderJob>> {
        self.conn
            .query_row(
                "SELECT id, kind, title, fire_at, status
                 FROM reminder_jobs
                 WHERE kind = 'test' AND status = 'pending'
                 ORDER BY created_at DESC LIMIT 1",
                [],
                |row| {
                    Ok(ReminderJob {
                        id: row.get(0)?,
                        kind: row.get(1)?,
                        task_id: None,
                        title: row.get(2)?,
                        fire_at: row.get(3)?,
                        status: row.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(Into::into)
    }

    fn migrate(&self) -> AppResult<()> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS lists (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT,
                icon TEXT,
                sort_order INTEGER NOT NULL,
                is_inbox INTEGER NOT NULL DEFAULT 0,
                archived_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT,
                description TEXT
            );
            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                list_id TEXT NOT NULL REFERENCES lists(id),
                title TEXT NOT NULL,
                importance INTEGER NOT NULL DEFAULT 1,
                description TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL,
                progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
                progress_before_complete INTEGER,
                completed_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT,
                revision INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS today_selections (
                task_id TEXT NOT NULL REFERENCES tasks(id),
                date TEXT NOT NULL,
                selected INTEGER NOT NULL,
                PRIMARY KEY (task_id, date)
            );
            CREATE TABLE IF NOT EXISTS reminder_jobs (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                title TEXT NOT NULL,
                fire_at TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS delivery_log (
                unique_key TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                last_error TEXT,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tasks_list_sort ON tasks(list_id, sort_order);
            CREATE INDEX IF NOT EXISTS idx_today_date ON today_selections(date, selected);
            CREATE INDEX IF NOT EXISTS idx_reminder_fire ON reminder_jobs(status, fire_at);
            ",
        )?;
        let current: i32 = self
            .conn
            .query_row(
                "SELECT CAST(value AS INTEGER) FROM meta WHERE key='schema_version'",
                [],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(0);
        if current > SCHEMA_VERSION {
            return Err(AppError::Message(
                "资料库版本较新，请使用更新的知行打开。".into(),
            ));
        }
        // Additive to schema 7. Preserve NULL for projects that have never
        // had a description, including those from older restored workspaces.
        if !self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('lists') WHERE name='description')",
            [],
            |row| row.get::<_, bool>(0),
        )? {
            self.conn.execute("ALTER TABLE lists ADD COLUMN description TEXT", [])?;
        }
        self.migrate_v2()?;
        self.migrate_schedule()?;
        self.migrate_steps()?;
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS purged (
                kind TEXT NOT NULL CHECK(kind IN ('a', 'b')),
                id TEXT NOT NULL,
                PRIMARY KEY (kind, id)
            ) WITHOUT ROWID;",
        )?;
        self.conn.execute_batch("CREATE TABLE IF NOT EXISTS sync_local(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS focus_history(id TEXT PRIMARY KEY, at TEXT NOT NULL, title TEXT NOT NULL, seconds INTEGER NOT NULL, full INTEGER NOT NULL);")?;
        // Additive to schema 7. Old databases and backup previews do not need this
        // table until opened for use. Never let a delayed local retry revive an ID.
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS focus_purged(id TEXT PRIMARY KEY) WITHOUT ROWID;
             CREATE TRIGGER IF NOT EXISTS ignore_purged_focus BEFORE INSERT ON focus_history
             WHEN EXISTS (SELECT 1 FROM focus_purged WHERE id=NEW.id)
             BEGIN
                 SELECT RAISE(IGNORE);
             END;",
        )?;
        // Whole-workspace backups include this local collection. It is deliberately
        // absent from wire_rows and has no task or reminder foreign keys.
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS calendars_local(
                id INTEGER PRIMARY KEY CHECK(id=1),
                data TEXT NOT NULL CHECK(json_valid(data))
            );",
        )?;
        self.conn.execute(
            "INSERT INTO meta(key, value) VALUES ('schema_version', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![SCHEMA_VERSION.to_string()],
        )?;
        Ok(())
    }

    fn migrate_v2(&self) -> AppResult<()> {
        let columns = [
            ("plan_start", "TEXT"),
            ("plan_end", "TEXT"),
            ("due_date", "TEXT"),
            ("due_time", "TEXT"),
            ("plan_from", "TEXT"),
            ("plan_until", "TEXT"),
            ("remind_at", "TEXT"),
            ("advance", "INTEGER NOT NULL DEFAULT -1"),
            ("repeat_rule", "TEXT NOT NULL DEFAULT ''"),
            ("previous_id", "TEXT"),
            ("removed_from", "TEXT"),
        ];
        for (name, ty) in columns {
            let exists: i64 = self.conn.query_row(
                "SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name = ?1",
                params![name],
                |row| row.get(0),
            )?;
            if exists == 0 {
                self.conn
                    .execute(&format!("ALTER TABLE tasks ADD COLUMN {name} {ty}"), [])?;
            }
        }
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS steps (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL REFERENCES tasks(id),
                title TEXT NOT NULL,
                done INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS changes (
                id TEXT PRIMARY KEY,
                entity_id TEXT NOT NULL,
                kind TEXT NOT NULL,
                payload TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_steps_task ON steps(task_id, sort_order);
            CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date, completed_at);
            ",
        )?;
        Ok(())
    }

    fn ensure_workspace(&mut self) -> AppResult<()> {
        let timezone = iana_time_zone::get_timezone().unwrap_or_else(|_| "Local".into());
        self.rebase_pending(&timezone)?;

        let existing_inbox: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM lists WHERE is_inbox = 1 AND deleted_at IS NULL LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        let inbox_id = if let Some(id) = existing_inbox {
            id
        } else {
            let id = Uuid::new_v4().to_string();
            let now = now_utc();
            self.conn.execute(
                "INSERT INTO lists (id, name, color, icon, sort_order, is_inbox, created_at, updated_at)
                 VALUES (?1, ?2, '#315ACB', 'inbox', 0, 1, ?3, ?3)",
                params![id, INBOX_NAME, now],
            )?;
            id
        };

        self.conn.execute(
            "INSERT INTO meta(key, value) VALUES ('workspace_id', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![self.workspace_id],
        )?;

        self.timezone = timezone;
        self.inbox_id = inbox_id;
        Ok(())
    }

    #[cfg(test)]
    pub fn delivery_attempts(&self, job_id: &str) -> AppResult<i64> {
        let unique_key = format!("job:{job_id}");
        let attempts = self.conn.query_row(
            "SELECT attempts FROM delivery_log WHERE unique_key = ?1",
            params![unique_key],
            |row| row.get(0),
        )?;
        Ok(attempts)
    }

    #[cfg(test)]
    pub fn task_count(&self) -> AppResult<i64> {
        let count = self.conn.query_row(
            "SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;
        Ok(count)
    }
}

pub fn today_key() -> String {
    clock::today_key()
}

pub fn now_utc() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn load_device_prefs() -> AppResult<DevicePrefs> {
    let path = paths::device_prefs_path()?;
    if paths::metadata(&path)?.is_none() {
        return Ok(DevicePrefs::default());
    }
    let text = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&text)?)
}

// Serialize the read/modify/write cycle so a theme change cannot revert a
// concurrent privacy choice. Readers always see a complete preferences file.
pub fn update_device_prefs(edit: impl FnOnce(&mut DevicePrefs)) -> AppResult<DevicePrefs> {
    use std::io::Write;
    static PREFS: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = PREFS.lock().map_err(|_| AppError::Message("设置保存失败。".into()))?;
    let mut prefs = load_device_prefs()?;
    edit(&mut prefs);
    let path = paths::device_prefs_path()?;
    let temp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let bytes = serde_json::to_vec_pretty(&prefs)?;
    let mut f = paths::new_private_file(&temp)?;
    let result = (|| -> std::io::Result<()> {
        f.write_all(&bytes)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result?;
    Ok(prefs)
}

pub(crate) fn load_workspace_id() -> AppResult<Option<String>> {
    let path = paths::current_workspace_path()?;
    let Some(info) = paths::metadata(&path)? else {
        return Ok(None);
    };
    let damaged = || AppError::Message("当前资料库的指向文件损坏。".into());
    if !info.is_file() || info.len() > 64 * 1024 {
        return Err(damaged());
    }
    let current: CurrentWorkspace =
        serde_json::from_slice(&fs::read(&path)?).map_err(|_| damaged())?;
    if !paths::valid_workspace_id(&current.workspace_id) {
        return Err(AppError::Message("当前资料库标识无效。".into()));
    }
    Ok(Some(current.workspace_id))
}

pub(crate) fn save_workspace_id(
    workspace_id: &str,
    check: impl FnOnce() -> AppResult<()>,
) -> AppResult<()> {
    use std::io::Write;
    let path = paths::current_workspace_path()?;
    let temp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let payload = serde_json::to_vec_pretty(&CurrentWorkspace {
        workspace_id: workspace_id.to_owned(),
    })?;
    let mut file = paths::new_private_file(&temp)?;
    let saved = (|| -> AppResult<()> {
        file.write_all(&payload)?;
        file.sync_all()?;
        drop(file);
        check()?;
        Ok(fs::rename(&temp, &path)?)
    })();
    if saved.is_err() {
        let _ = fs::remove_file(&temp);
    }
    saved
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    use crate::TEST_ENV as TEST_LOCK;

    fn with_temp_db<T>(f: impl FnOnce() -> T) -> T {
        let _guard = TEST_LOCK.lock().unwrap();
        let dir = env::temp_dir().join(format!("zhixing-m0-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        unsafe {
            env::set_var("ZHIXING_DATA_DIR", &dir);
            env::set_var("ZHIXING_PROFILE", "test");
        }
        let result = f();
        clock::set_today_override(None);
        unsafe {
            env::remove_var("ZHIXING_DATA_DIR");
            env::remove_var("ZHIXING_PROFILE");
        }
        let _ = fs::remove_dir_all(dir);
        result
    }

    #[test]
    fn privacy_defaults_survive_upgrades_and_unrelated_preference_changes() {
        with_temp_db(|| {
            let path = paths::device_prefs_path().unwrap();
            fs::write(&path, r#"{"closeHintAcknowledged":true,"language":"ja"}"#).unwrap();
            let old = load_device_prefs().unwrap();
            assert!(old.hide_notification_titles && old.close_hint_acknowledged);
            crate::set_hide_notification_titles(false).unwrap();
            crate::set_appearance("sky".into(), "dark".into()).unwrap();
            let updated = load_device_prefs().unwrap();
            assert!(!updated.hide_notification_titles);
            assert_eq!(updated.language, "ja");
            assert!(updated.close_hint_acknowledged);
            assert_eq!(serde_json::to_value(updated).unwrap()["hideNotificationTitles"], false);
            fs::write(path, "{").unwrap();
            assert!(load_device_prefs().unwrap_or_default().hide_notification_titles);
        });
    }

    #[test]
    fn first_launch_is_empty_and_persists_one_task() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let boot = db.bootstrap().unwrap();
            assert!(db.list_today_tasks().unwrap().is_empty());
            assert!(!boot.sqlite_version.is_empty());

            let created = db.create_today_task("  买牛奶  ").unwrap();
            assert_eq!(created.title, "买牛奶");
            assert_eq!(db.list_today_tasks().unwrap().len(), 1);

            drop(db);
            let db = Database::open().unwrap();
            let tasks = db.list_today_tasks().unwrap();
            assert_eq!(tasks.len(), 1);
            assert_eq!(tasks[0].title, "买牛奶");
            assert_eq!(tasks[0].id, created.id);
        });
    }

    #[test]
    fn rejects_blank_title() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let err = db.create_today_task("   ").unwrap_err();
            assert!(err.to_string().contains("请输入任务名称"));
        });
    }

    #[test]
    fn reminder_send_counts_once() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let job = db.schedule_test_reminder(5).unwrap();
            assert!(db.claim_job(&job.id).unwrap());
            db.mark_job_result(&job.id, true, None).unwrap();
            assert_eq!(db.delivery_attempts(&job.id).unwrap(), 1);
            db.mark_job_result(&job.id, true, None).unwrap();
            assert_eq!(db.delivery_attempts(&job.id).unwrap(), 1);
        });
    }

    #[test]
    fn midnight_keeps_task_but_leaves_today_view() {
        with_temp_db(|| {
            clock::set_today_override(Some("2027-03-15"));
            let mut db = Database::open().unwrap();
            let created = db.create_today_task("跨日任务").unwrap();
            assert_eq!(db.list_today_tasks().unwrap().len(), 1);

            clock::set_today_override(Some("2027-03-16"));
            assert!(db.list_today_tasks().unwrap().is_empty());
            assert_eq!(db.task_count().unwrap(), 1);
            assert_eq!(created.title, "跨日任务");
        });
    }

    #[test]
    fn test_open_does_not_touch_production_root() {
        with_temp_db(|| {
            let db = Database::open().unwrap();
            let boot = db.bootstrap().unwrap();
            let production = paths::production_data_root().unwrap();
            assert!(
                !boot
                    .db_path
                    .starts_with(&production.to_string_lossy().to_string())
            );
        });
    }
}
