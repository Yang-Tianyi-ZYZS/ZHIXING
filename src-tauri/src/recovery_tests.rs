use super::*;
use std::env;

struct Sandbox(PathBuf);

impl Drop for Sandbox {
    fn drop(&mut self) {
        unsafe {
            env::remove_var("ZHIXING_DATA_DIR");
            env::remove_var("ZHIXING_PROFILE");
        }
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn isolated(test: impl FnOnce(&Path)) {
    let _lock = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    let root = Sandbox(env::temp_dir().join(format!("zhixing-startup-{}", Uuid::new_v4())));
    unsafe {
        env::set_var("ZHIXING_PROFILE", "test");
        env::set_var("ZHIXING_DATA_DIR", &root.0);
    }
    test(&root.0);
}

fn failed() -> String {
    Database::open()
        .err()
        .expect("must not create a replacement")
        .to_string()
}

#[test]
fn hot_journal_after_forced_exit_rolls_back_before_startup_validation() {
    isolated(|root| {
        let mut db = Database::open().unwrap();
        for i in 0..13 {
            db.create_today_task(&format!("committed {i}")).unwrap();
        }
        let path = db.db_path.clone();
        let journal = sidecar(&path, "-journal");
        let marker = fs::read(root.join("current-workspace.json")).unwrap();
        db.conn
            .execute_batch(
                "PRAGMA journal_mode=DELETE; PRAGMA cache_size=2;
             BEGIN IMMEDIATE; UPDATE tasks SET notes=zeroblob(25000);",
            )
            .unwrap();
        // Freeze the bytes after a cache spill and before rollback, then
        // reproduce the exact state of a process that exited without closing.
        let main = fs::read(&path).unwrap();
        let log = fs::read(&journal).unwrap();
        drop(db);
        fs::write(&path, main).unwrap();
        fs::write(&journal, log).unwrap();
        assert!(read_database(&path, None).is_err());
        let fresh = Database::open().unwrap();
        assert_eq!(fresh.db_path, path);
        assert_eq!(fresh.task_count().unwrap(), 13);
        assert_eq!(
            fresh
                .conn
                .query_row("SELECT sum(length(notes)) FROM tasks", [], |row| row
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            fs::read(root.join("current-workspace.json")).unwrap(),
            marker
        );
        assert!(!journal.exists());
    });
}

#[test]
fn retry_never_creates_a_profile_and_damaged_device_preferences_do_not_block_loading() {
    isolated(|root| {
        assert_eq!(retry().err().unwrap().to_string(), MISSING_MARKER);
        assert!(!root.join("profiles").exists());
        assert!(!root.join("current-workspace.json").exists());
        let db = create_empty().unwrap();
        fs::write(root.join("device.json"), "broken").unwrap();
        let info = retry().unwrap().bootstrap().unwrap();
        assert_eq!(info.workspace_id, db.workspace_id);
        assert!(!info.close_hint_acknowledged);
        assert_eq!(
            fs::read_to_string(root.join("device.json")).unwrap(),
            "broken"
        );
    });
}

#[test]
fn missing_or_invalid_marker_never_publishes_a_blank_profile() {
    isolated(|root| {
        let mut db = Database::open().unwrap();
        db.create_today_task("original").unwrap();
        let path = db.db_path.clone();
        drop(db);
        let marker = root.join("current-workspace.json");
        let original = fs::read(&marker).unwrap();
        let before = fs::read(&path).unwrap();
        fs::remove_file(&marker).unwrap();
        assert_eq!(failed(), MISSING_MARKER);
        assert!(!marker.exists());
        for broken in [
            "",
            "{",
            "{}",
            r#"{"workspaceId":""}"#,
            r#"{"workspaceId":"../escape"}"#,
        ] {
            fs::write(&marker, broken).unwrap();
            failed();
            assert_eq!(fs::read_to_string(&marker).unwrap(), broken);
        }
        assert!(!root.join("escape").exists());
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::read_dir(root.join("profiles")).unwrap().count(), 1);
        fs::write(marker, original).unwrap();
        assert_eq!(Database::open().unwrap().task_count().unwrap(), 1);
    });
}

#[test]
fn missing_zero_length_invalid_and_unrelated_files_are_never_initialized() {
    isolated(|root| {
        fs::create_dir(root).unwrap();
        let id = Uuid::new_v4().to_string();
        let marker = root.join("current-workspace.json");
        fs::write(&marker, format!(r#"{{"workspaceId":"{id}"}}"#)).unwrap();
        let dir = root.join("profiles").join(&id);
        let path = dir.join("main.sqlite3");
        assert_eq!(failed(), MISSING_DB);
        assert!(!dir.exists());
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(failed(), MISSING_DB);
        assert!(!path.exists());
        for broken in ["", "not a database"] {
            fs::write(&path, broken).unwrap();
            failed();
            assert_eq!(fs::read_to_string(&path).unwrap(), broken);
            assert!(!candidates().unwrap()[0].valid);
        }
        fs::remove_file(&path).unwrap();
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE unrelated(i)")
            .unwrap();
        let bytes = fs::read(&path).unwrap();
        failed();
        assert_eq!(fs::read(&path).unwrap(), bytes);
    });
}

#[test]
fn identity_schema_and_foreign_keys_are_checked_before_migration() {
    isolated(|_| {
        let db = Database::open().unwrap();
        let id = db.workspace_id.clone();
        db.conn
            .execute(
                "UPDATE meta SET value=?1 WHERE key='workspace_id'",
                [Uuid::new_v4().to_string()],
            )
            .unwrap();
        assert!(failed().contains("标识"));
        assert!(!candidates().unwrap()[0].valid);
        db.conn
            .execute("UPDATE meta SET value=?1 WHERE key='workspace_id'", [&id])
            .unwrap();
        db.conn
            .execute_batch("UPDATE meta SET value='99' WHERE key='schema_version'")
            .unwrap();
        assert!(failed().contains("版本较新"));
        db.conn
            .execute_batch("UPDATE meta SET value='bad' WHERE key='schema_version'")
            .unwrap();
        assert_eq!(failed(), INVALID);
        db.conn
            .execute_batch(
                "UPDATE meta SET value='7' WHERE key='schema_version';
             PRAGMA foreign_keys=OFF;
             INSERT INTO today_selections VALUES('missing','2026-12-22',1);",
            )
            .unwrap();
        assert_eq!(failed(), INVALID);
        db.conn
            .execute_batch("DELETE FROM today_selections; ALTER TABLE tasks DROP COLUMN plan_until")
            .unwrap();
        assert_eq!(failed(), INVALID);
        assert!(db.conn.prepare("SELECT plan_until FROM tasks").is_err());
        db.conn.execute_batch("DROP TABLE tasks").unwrap();
        failed();
        assert!(!db.conn.table_exists(None, "tasks").unwrap());
    });
}

#[test]
fn read_only_source_can_be_recovered_to_an_independent_offline_profile() {
    isolated(|root| {
        let mut db = Database::open().unwrap();
        db.create_today_task("keep").unwrap();
        db.create_today_task("trash").unwrap();
        db.conn
            .execute_batch(
                "UPDATE tasks SET deleted_at='2026-01-01' WHERE title='trash';
             INSERT INTO sync_local VALUES(1,'old peer');",
            )
            .unwrap();
        let path = db.db_path.clone();
        let id = db.workspace_id.clone();
        drop(db);
        let before = fs::read(&path).unwrap();
        let old_permissions = fs::metadata(&path).unwrap().permissions();
        let mut readonly = old_permissions.clone();
        readonly.set_readonly(true);
        fs::set_permissions(&path, readonly).unwrap();
        assert_eq!(failed(), READ_ONLY);
        let marker = root.join("current-workspace.json");
        fs::write(&marker, "damaged").unwrap();
        let candidate = candidates().unwrap().remove(0);
        assert!(candidate.valid);
        assert_eq!(candidate.task_count, 1);
        assert_eq!(candidate.trash_count, 1);
        let preview = preview(&candidate.id).unwrap();
        assert_eq!(preview.titles, ["keep"]);
        let restored = recover(&candidate.id, &preview.token).unwrap();
        fs::set_permissions(&path, old_permissions).unwrap();
        assert_ne!(restored.workspace_id, id);
        assert_eq!(restored.task_count().unwrap(), 1);
        assert_eq!(
            restored
                .conn
                .query_row("SELECT count(*) FROM sync_local", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(
            fs::read_to_string(restored.db_path.with_file_name("previous-workspace.json")).unwrap(),
            "damaged"
        );
        assert_eq!(
            Database::open().unwrap().workspace_id,
            restored.workspace_id
        );
    });
}

#[test]
fn changed_marker_database_or_backup_invalidates_the_preview() {
    isolated(|root| {
        let mut db = Database::open().unwrap();
        let workspace = format!("workspace:{}", db.workspace_id);
        let marker = root.join("current-workspace.json");
        let snap = preview(&workspace).unwrap();
        db.create_today_task("later").unwrap();
        assert!(recover(&workspace, &snap.token).is_err());
        let snap = preview(&workspace).unwrap();
        fs::write(&marker, "damaged").unwrap();
        assert!(recover(&workspace, &snap.token).is_err());
        let file = backup::create_manual_backup(&db).unwrap();
        let entry = candidates()
            .unwrap()
            .into_iter()
            .find(|c| c.kind == "manual")
            .unwrap();
        let snap = preview(&entry.id).unwrap();
        assert!(recover(&workspace, &snap.token).is_err());
        fs::write(file.path, "broken").unwrap();
        assert!(recover(&entry.id, &snap.token).is_err());
        assert!(preview(&entry.id).is_err());
        assert!(preview("backup:../foreign.sqlite3").is_err());
        assert_eq!(fs::read_to_string(marker).unwrap(), "damaged");
        assert_eq!(fs::read_dir(root.join("profiles")).unwrap().count(), 1);
    });
}

#[test]
fn backups_survive_loss_of_the_profile_and_explicit_empty_creation() {
    isolated(|root| {
        let mut db = Database::open().unwrap();
        db.create_today_task("snapshot").unwrap();
        let backup = backup::create_manual_backup(&db).unwrap();
        let bytes = fs::read(&backup.path).unwrap();
        drop(db);
        fs::remove_dir_all(root.join("profiles")).unwrap();
        fs::remove_file(root.join("current-workspace.json")).unwrap();
        assert_eq!(failed(), MISSING_MARKER);
        let entry = candidates().unwrap().remove(0);
        let snap = preview(&entry.id).unwrap();
        let restored = recover(&entry.id, &snap.token).unwrap();
        assert_eq!(restored.task_count().unwrap(), 1);
        fs::write(root.join("current-workspace.json"), "broken").unwrap();
        let empty = create_empty().unwrap();
        assert_eq!(empty.task_count().unwrap(), 0);
        assert_ne!(empty.workspace_id, restored.workspace_id);
        assert_eq!(restored.task_count().unwrap(), 1);
        assert_eq!(fs::read(&backup.path).unwrap(), bytes);
        assert_eq!(Database::open().unwrap().workspace_id, empty.workspace_id);
    });
}

#[test]
fn recovery_includes_committed_wal_frames_and_detects_wal_changes() {
    isolated(|_| {
        let mut db = Database::open().unwrap();
        db.conn
            .execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")
            .unwrap();
        db.create_today_task("in the WAL").unwrap();
        let id = format!("workspace:{}", db.workspace_id);
        let old = preview(&id).unwrap();
        let main = fs::read(&db.db_path).unwrap();
        db.create_today_task("new frame").unwrap();
        assert_eq!(fs::read(&db.db_path).unwrap(), main);
        assert!(recover(&id, &old.token).is_err());
        let snap = preview(&id).unwrap();
        let restored = recover(&id, &snap.token).unwrap();
        assert_eq!(restored.task_count().unwrap(), 2);
        assert_eq!(fs::read(&db.db_path).unwrap(), main);
        assert_eq!(db.task_count().unwrap(), 2);
    });
}

#[test]
fn publication_failure_preserves_the_marker_and_removes_only_its_own_stage() {
    isolated(|root| {
        let db = Database::open().unwrap();
        let marker = root.join("current-workspace.json");
        let before = fs::read(&marker).unwrap();
        let permissions = fs::metadata(&marker).unwrap().permissions();
        let mut read_only = permissions.clone();
        read_only.set_readonly(true);
        fs::set_permissions(&marker, read_only).unwrap();
        let outcome = create_empty();
        fs::set_permissions(&marker, permissions).unwrap();
        assert_eq!(outcome.err().unwrap().to_string(), READ_ONLY);
        assert_eq!(fs::read(marker).unwrap(), before);
        assert_eq!(fs::read_dir(root.join("profiles")).unwrap().count(), 1);
        assert_eq!(Database::open().unwrap().workspace_id, db.workspace_id);
    });
}

#[cfg(unix)]
#[test]
fn linked_database_and_unwritable_directory_are_not_replaced() {
    use std::os::unix::fs::symlink;
    isolated(|root| {
        let db = Database::open().unwrap();
        let path = db.db_path.clone();
        let key = format!("workspace:{}", db.workspace_id);
        drop(db);
        let other = root.join("other.sqlite3");
        fs::rename(&path, &other).unwrap();
        symlink(&other, &path).unwrap();
        let before = fs::read(&other).unwrap();
        failed();
        assert!(!candidates().unwrap()[0].valid);
        assert!(preview(&key).is_err());
        assert_eq!(fs::read(&other).unwrap(), before);
        let permissions = fs::metadata(root).unwrap().permissions();
        let mut read_only = permissions.clone();
        read_only.set_readonly(true);
        fs::set_permissions(root, read_only).unwrap();
        let result = create_empty();
        fs::set_permissions(root, permissions).unwrap();
        assert_eq!(result.err().unwrap().to_string(), READ_ONLY);
        assert!(path.is_symlink());
    });
}
