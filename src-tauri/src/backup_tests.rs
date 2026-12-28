use super::*;
use chrono::TimeZone;
use std::env;

struct TempRoot(PathBuf);

#[cfg(target_os = "linux")]
#[test]
fn database_backups_and_preferences_are_private_even_with_permissive_umask() {
    use std::os::unix::fs::PermissionsExt;
    isolated(|db| {
        let file = create_manual_backup(db).unwrap();
        crate::set_hide_notification_titles(true).unwrap();
        let marker = paths::current_workspace_path().unwrap();
        let prefs = paths::device_prefs_path().unwrap();
        for p in [db.db_path.as_path(), Path::new(&file.path), &marker, &prefs] {
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(p), 0o600);
            if p != marker && p != prefs {
                assert_eq!(mode(p.parent().unwrap()), 0o700);
            }
        }
        fs::set_permissions(&db.db_path, fs::Permissions::from_mode(0o644)).unwrap();
        *db = Database::open().unwrap();
        assert_eq!(fs::metadata(&db.db_path).unwrap().permissions().mode() & 0o777, 0o600);
    });
}

#[test]
fn project_description_survives_restore_and_upgrades_old_backups_only_on_the_copy() {
    isolated(|db| {
        let id = db.create_list("原项目", None).unwrap().id;
        db.conn.execute("ALTER TABLE lists DROP COLUMN description", []).unwrap();
        let old = create_manual_backup(db).unwrap();
        *db = Database::open().unwrap();
        let key = format!("a/{id}");
        assert!(!crate::wire_rows::snapshot(db).unwrap()[&key].contains_key("description"));
        db.edit_list(&id, "新项目", "#123456", true, Some("第一阶段\n验收")).unwrap();
        let new = create_manual_backup(db).unwrap();
        let selection = preview(db, &old.path).unwrap();
        restore(db, &old.path, &selection.token).unwrap();
        let old_item = &db.list_lists(true).unwrap()[1];
        assert_eq!(old_item.name, "原项目");
        assert!(old_item.description.is_empty());
        assert!(!crate::wire_rows::snapshot(db).unwrap()[&key].contains_key("description"));
        assert!(read_only(Path::new(&old.path)).unwrap()
            .prepare("SELECT description FROM lists").is_err());
        let selection = preview(db, &new.path).unwrap();
        restore(db, &new.path, &selection.token).unwrap();
        let restored = &db.list_lists(false).unwrap()[1];
        assert_eq!(restored.name, "新项目");
        assert_eq!(restored.description, "第一阶段\n验收");
    });
}

#[test]
fn schema_7_without_focus_markers_opens_and_restores_without_changing_the_source() {
    isolated(|db| {
        let id = Uuid::new_v4().to_string();
        db.conn.execute_batch(
            "DROP TRIGGER ignore_purged_focus; DROP TABLE focus_purged;",
        ).unwrap();
        db.conn.execute(
            "INSERT INTO focus_history VALUES(?1,'2026-12-20T10:00','复习',1500,1)",
            [&id],
        ).unwrap();
        let old = create_manual_backup(db).unwrap();
        *db = Database::open().unwrap();
        assert!(db.conn.table_exists(None, "focus_purged").unwrap());
        assert_eq!(db.trash_preview().unwrap().focus, 1);
        let selected = preview(db, &old.path).unwrap();
        restore(db, &old.path, &selected.token).unwrap();
        assert!(!read_only(Path::new(&old.path)).unwrap().table_exists(None, "focus_purged").unwrap());
        assert!(db.conn.table_exists(None, "focus_purged").unwrap());
        let before = db.trash_preview().unwrap();
        assert_eq!((before.focus, before.named_focus), (1, 1));
        db.clear_selection(&before.token, false, crate::trash::FocusChange::Clear).unwrap();
        *db = Database::open().unwrap();
        assert_eq!(db.trash_preview().unwrap().focus, 0);
        assert!(crate::wire_rows::snapshot(db).unwrap()[&format!("e/{id}")].contains_key("purged"));
    });
}

#[test]
fn manual_restore_after_purge_distinguishes_the_two_snapshots_and_survives_restart() {
    isolated(|db| {
        let old = db.db_path.clone();
        let ids: Vec<_> = (1..=13)
            .map(|i| {
                db.create_task_in_list(&format!("task {i}"), None, true)
                    .unwrap()
                    .id
            })
            .collect();
        let manual = create_manual_backup(db).unwrap();
        for id in &ids[11..] {
            db.atomic(|db| db.delete_task(id)).unwrap();
        }
        let purge = db.empty_trash(&db.trash_preview().unwrap().token).unwrap();
        assert_eq!(db.task_count().unwrap(), 11);
        let trash = preview(db, &purge.path).unwrap();
        assert_eq!((trash.task_count, trash.trash_count), (11, 2));
        let selected = preview(db, &manual.path).unwrap();
        assert_eq!((selected.task_count, selected.trash_count), (13, 0));
        let phases = std::cell::RefCell::new(vec![]);
        restore_with_progress(db, &manual.path, &selected.token, |p| {
            phases.borrow_mut().push(p)
        })
        .unwrap();
        assert_eq!(
            phases.into_inner(),
            ["checking", "preparing", "saving", "switching"]
        );
        assert_ne!(db.db_path, old);
        assert_eq!(
            read_only(&old)
                .unwrap()
                .query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            11
        );
        let fresh = Database::open().unwrap();
        assert_eq!(fresh.workspace_id, db.workspace_id);
        assert_eq!(fresh.task_count().unwrap(), 13);
        for id in ids {
            assert!(fresh.get_task(&id).is_ok());
        }
    });
}

#[test]
fn busy_sync_or_database_times_out_without_switching() {
    let service = crate::sync::Service::default();
    let _scan = service.lock().unwrap();
    assert!(service.lock_for_restore(Instant::now()).is_err());
    let mutex = Mutex::new(());
    let _writer = mutex.lock().unwrap();
    assert!(wait_for_lock(&mutex, Instant::now()).is_err());
}

#[test]
fn external_sqlite_lock_returns_prompt_feedback_then_restore_can_retry() {
    isolated(|db| {
        db.create_task_in_list("committed", None, true).unwrap();
        let backup = create_manual_backup(db).unwrap();
        let old = db.workspace_id.clone();
        let p = preview(db, &backup.path).unwrap();
        let other = Connection::open(&db.db_path).unwrap();
        other.execute_batch("BEGIN EXCLUSIVE").unwrap();
        let start = Instant::now();
        let error = while_restoring(db, |d| restore(d, &backup.path, &p.token)).unwrap_err();
        assert_eq!(error.to_string(), OCCUPIED);
        assert!(start.elapsed() < Duration::from_secs(3));
        assert_eq!(db.workspace_id, old);
        other.execute_batch("ROLLBACK").unwrap();
        let ms: i64 = db
            .conn
            .query_row("PRAGMA busy_timeout", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ms as u128, DB_BUSY_TIMEOUT.as_millis());
        let again = preview(db, &backup.path).unwrap();
        while_restoring(db, |d| restore(d, &backup.path, &again.token)).unwrap();
        assert_ne!(db.workspace_id, old);
        assert_eq!(db.task_count().unwrap(), 1);
    });
}

#[test]
fn backup_of_connection_with_uncommitted_writes_stops_then_can_be_retried() {
    let source = Connection::open_in_memory().unwrap();
    let mut dest = Connection::open_in_memory().unwrap();
    source
        .execute_batch("CREATE TABLE demo(i); BEGIN IMMEDIATE; INSERT INTO demo VALUES(1);")
        .unwrap();
    let failed = copy_with_limit(&source, &mut dest, Duration::from_millis(35)).unwrap_err();
    assert!(failed.to_string().contains("复制已停止"));
    source.execute_batch("COMMIT").unwrap();
    copy_db(&source, &mut dest).unwrap();
    assert_eq!(
        dest.query_row("SELECT i FROM demo", [], |r| r.get::<_, i32>(0))
            .unwrap(),
        1
    );
}

impl Drop for TempRoot {
    fn drop(&mut self) {
        unsafe {
            env::remove_var("ZHIXING_DATA_DIR");
            env::remove_var("ZHIXING_PROFILE");
        }
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn isolated(test: impl FnOnce(&mut Database)) {
    let _lock = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    let root = TempRoot(env::temp_dir().join(format!("zhixing-backup-{}", Uuid::new_v4())));
    unsafe {
        env::set_var("ZHIXING_PROFILE", "test");
        env::set_var("ZHIXING_DATA_DIR", &root.0);
    }
    let mut db = Database::open().unwrap();
    test(&mut db);
}

#[test]
fn calendars_survive_reopen_backup_and_restore_without_tasks() {
    use crate::calendars::{read_calendars, tests::sample};
    isolated(|db| {
        assert!(read_calendars(&db.conn).unwrap().is_empty());
        let expected = sample();
        db.replace_calendars(&expected).unwrap();
        *db = Database::open().unwrap();
        assert_eq!(read_calendars(&db.conn).unwrap(), expected);
        assert_eq!(db.task_count().unwrap(), 0);
        assert!(
            db.replace_calendars(&[expected[0].clone(), expected[0].clone()])
                .is_err()
        );
        assert_eq!(read_calendars(&db.conn).unwrap(), expected);
        let file = create_manual_backup(db).unwrap();
        let old = preview(db, &file.path).unwrap();
        db.replace_calendars(&[]).unwrap();
        assert!(read_calendars(&db.conn).unwrap().is_empty());
        assert!(restore(db, &file.path, &old.token).is_err());
        let fresh = preview(db, &file.path).unwrap();
        restore(db, &file.path, &fresh.token).unwrap();
        assert_eq!(read_calendars(&db.conn).unwrap(), expected);
        assert_eq!(db.task_count().unwrap(), 0);
    });
}

#[test]
fn pre_calendar_backups_restore_to_an_empty_local_collection() {
    use crate::calendars::{read_calendars, tests::sample};
    isolated(|db| {
        db.create_task_in_list("v6", None, false).unwrap();
        db.conn
            .execute_batch(
                "DROP TABLE calendars_local; UPDATE meta SET value='6' WHERE key='schema_version';",
            )
            .unwrap();
        *db = Database::open().unwrap();
        let file = list_backups()
            .unwrap()
            .into_iter()
            .find(|b| b.kind == "upgrade")
            .unwrap();
        assert_eq!(file.schema_version, 6);
        db.replace_calendars(&sample()).unwrap();
        let draft = preview(db, &file.path).unwrap();
        restore(db, &file.path, &draft.token).unwrap();
        assert!(read_calendars(&db.conn).unwrap().is_empty());
        assert_eq!(db.task_count().unwrap(), 1);
    });
}

#[test]
fn restore_is_offline_durable_and_reversible() {
    isolated(|db| {
        let task = db.create_task_in_list("before", None, true).unwrap();
        db.conn
            .execute("INSERT INTO sync_local VALUES(1,'old peer')", [])
            .unwrap();
        let original = db.workspace_id.clone();
        let original_path = db.db_path.clone();
        let file = create_manual_backup(db).unwrap();
        db.create_task_in_list("after", None, true).unwrap();
        let draft = preview(db, &file.path).unwrap();
        let temporary = PathBuf::from(&draft.isolated_dir);
        assert_eq!(draft.task_count, 1);
        let token = draft.token.clone();
        drop(draft);
        assert!(!temporary.exists());
        restore(db, &file.path, &token).unwrap();
        assert_ne!(db.workspace_id, original);
        assert!(original_path.is_file());
        assert_eq!(db.get_task(&task.id).unwrap().title, "before");
        assert_eq!(db.task_count().unwrap(), 1);
        assert_eq!(
            db.conn
                .query_row("SELECT COUNT(*) FROM sync_local", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        let fresh = Database::open().unwrap();
        assert_eq!(fresh.workspace_id, db.workspace_id);
        assert_eq!(fresh.task_count().unwrap(), 1);
        let undo = list_backups()
            .unwrap()
            .into_iter()
            .find(|b| b.kind == "restore")
            .unwrap();
        assert_eq!(undo.task_count, 2);
        let draft = preview(db, &undo.path).unwrap();
        restore(db, &undo.path, &draft.token).unwrap();
        assert_eq!(db.task_count().unwrap(), 2);
        assert!(Path::new(&file.path).is_file());
    })
}

#[test]
fn restoring_does_not_replay_test_or_overdue_notifications() {
    isolated(|db| {
        db.conn
            .execute_batch(
                "INSERT INTO reminder_jobs VALUES
                ('r1','test','test','2099-01-01T00:00:00.000Z','pending','2026'),
                ('r2','task:old','old','2000-01-01T00:00:00.000Z','pending','2026'),
                ('r3','task:future','future','2099-01-01T00:00:00.000Z','pending','2026')",
            )
            .unwrap();
        let file = create_manual_backup(db).unwrap();
        let draft = preview(db, &file.path).unwrap();
        restore(db, &file.path, &draft.token).unwrap();
        assert!(db.pending_test_reminder().unwrap().is_none());
        let status = |id: &str| {
            db.conn
                .query_row("SELECT status FROM reminder_jobs WHERE id=?1", [id], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap()
        };
        assert_eq!(status("r2"), "missed");
        assert_eq!(status("r3"), "pending");
    })
}

#[test]
fn stale_backup_or_newer_edits_cannot_be_restored_silently() {
    isolated(|db| {
        let file = create_manual_backup(db).unwrap();
        let draft = preview(db, &file.path).unwrap();
        let original = db.workspace_id.clone();
        db.create_task_in_list("keep", None, true).unwrap();
        assert!(restore(db, &file.path, &draft.token).is_err());
        let draft = preview(db, &file.path).unwrap();
        let replacement = create_manual_backup(db).unwrap();
        fs::copy(&replacement.path, &file.path).unwrap();
        assert!(restore(db, &file.path, &draft.token).is_err());
        fs::write(&file.path, "truncated").unwrap();
        assert!(preview(db, &file.path).is_err());
        assert!(restore(db, &file.path, &draft.token).is_err());
        assert!(preview(db, db.db_path.to_str().unwrap()).is_err());
        assert_eq!(db.workspace_id, original);
        assert_eq!(Database::open().unwrap().task_count().unwrap(), 1);
        assert_eq!(
            fs::read_dir(paths::data_root().unwrap().join("profiles"))
                .unwrap()
                .count(),
            1
        );
    })
}

#[test]
fn daily_rotation_uses_local_dates_and_preserves_protected_snapshots() {
    isolated(|db| {
        let at = Local.with_ymd_and_hms(2026, 1, 1, 12, 0, 0).unwrap().to_utc();
        let manual = save(db, "manual", at).unwrap();
        save(db, "upgrade", at).unwrap();
        save(db, "restore", at).unwrap();
        let dir = paths::backups_dir().unwrap();
        let legacy = dir.join("daily-2025-12-21T091011012Z.sqlite3");
        fs::copy(&manual.path, &legacy).unwrap();
        for offset in 0..9 {
            let time = at + chrono::Duration::days(offset);
            periodic(db, time).unwrap();
            periodic(db, time).unwrap();
            if offset == 0 {
                assert_eq!(get_backup_retention().unwrap(), Some(BackupRetention { days: 7, enabled: true }));
                assert!(!list_backups().unwrap().iter().any(|b| b.kind == "weekly"));
                save(db, "weekly", at).unwrap();
            }
            save(db, "event", time).unwrap();
            save(db, "event", time).unwrap();
        }
        let files = list_backups().unwrap();
        for (kind, count) in [
            ("manual", 1),
            ("legacy", 1),
            ("upgrade", 1),
            ("restore", 1),
            ("daily", 7),
            ("weekly", 0),
            ("event", 14),
        ] {
            assert_eq!(files.iter().filter(|f| f.kind == kind).count(), count);
        }
        let old = files.iter().find(|f| f.kind == "legacy").unwrap();
        assert_eq!(old.created_at, "2025-12-21T09:10:11.012Z");
        assert!(Path::new(&manual.path).is_file() && legacy.is_file());
    })
}

#[test]
fn first_cleanup_and_shorter_periods_need_confirmation_and_a_new_valid_copy() {
    isolated(|db| {
        let prefs = paths::device_prefs_path().unwrap();
        fs::write(&prefs, r#"{"closeHintAcknowledged":true,"language":"ja"}"#).unwrap();
        let at = Utc.with_ymd_and_hms(2026, 1, 1, 12, 0, 0).unwrap();
        let old = save(db, "daily", at).unwrap();
        let other = old.path.replace(&db.workspace_id, &Uuid::new_v4().to_string());
        fs::copy(&old.path, &other).unwrap();
        let future = save(db, "event", at + chrono::Duration::days(100)).unwrap();
        let today = at + chrono::Duration::days(30);
        periodic(db, today).unwrap();
        assert_eq!(get_backup_retention().unwrap(), None);
        assert!(Path::new(&old.path).is_file());
        assert!(set_backup_retention(7, true, false).is_err());
        assert!(set_backup_retention(0, true, true).is_err());
        assert!(set_backup_retention(3651, true, true).is_err());
        set_backup_retention(14, true, true).unwrap();
        set_backup_retention(30, true, false).unwrap();
        assert!(set_backup_retention(1, true, false).is_err());
        assert_eq!(get_backup_retention().unwrap(), Some(BackupRetention { days: 30, enabled: true }));
        set_backup_retention(1, true, true).unwrap();
        crate::set_appearance("pine".into(), "dark".into()).unwrap();
        let settings = crate::db::load_device_prefs().unwrap();
        assert_eq!(settings.language, "ja");
        assert_eq!(settings.backup_retention_days, Some(1));
        periodic(db, today).unwrap();
        assert!(Path::new(&old.path).is_file());
        periodic(db, today + chrono::Duration::days(1)).unwrap();
        assert!(!Path::new(&old.path).exists());
        assert!(Path::new(&other).is_file() && Path::new(&future.path).is_file());
    });
}

#[test]
fn disabling_cleanup_persists_and_keeps_old_and_new_snapshots_until_reconfirmed() {
    isolated(|db| {
        let at = Utc.with_ymd_and_hms(2026, 1, 1, 12, 0, 0).unwrap();
        set_backup_retention(14, true, true).unwrap();
        periodic(db, at).unwrap();
        let old = list_backups().unwrap().remove(0);
        let old_event = save(db, "event", at).unwrap();
        let old_weekly = save(db, "weekly", at).unwrap();
        let off = set_backup_retention(14, false, false).unwrap();
        assert!(!off.enabled);
        assert_eq!(off.days, 14);
        crate::set_appearance("pine".into(), "dark".into()).unwrap();
        assert_eq!(crate::db::load_device_prefs().unwrap().backup_retention_days, None);
        assert_eq!(get_backup_retention().unwrap(), Some(off));
        let later = at + chrono::Duration::days(60);
        periodic(db, later).unwrap();
        periodic(db, later).unwrap();
        let files = list_backups().unwrap();
        assert_eq!(files.iter().filter(|f| f.kind == "daily").count(), 2);
        for b in [&old, &old_event, &old_weekly] {
            assert!(Path::new(&b.path).is_file());
        }
        // A longer period still needs approval when re-enabling cleanup.
        assert!(set_backup_retention(30, true, false).is_err());
        assert!(!get_backup_retention().unwrap().unwrap().enabled);
        set_backup_retention(30, true, true).unwrap();
        assert!(Path::new(&old.path).is_file());
        periodic(db, later + chrono::Duration::days(1)).unwrap();
        assert!(!Path::new(&old.path).exists());
        assert_eq!(list_backups().unwrap().len(), 2);
    })
}

#[test]
fn explicit_off_is_not_a_fresh_install_even_when_there_are_no_automatic_files() {
    isolated(|db| {
        let at = Utc.with_ymd_and_hms(2026, 1, 1, 12, 0, 0).unwrap();
        let off = set_backup_retention(1, false, false).unwrap();
        periodic(db, at).unwrap();
        periodic(db, at + chrono::Duration::days(70)).unwrap();
        assert_eq!(get_backup_retention().unwrap(), Some(off));
        assert_eq!(list_backups().unwrap().len(), 2);
    })
}

#[test]
fn invalid_preferences_or_a_failed_new_snapshot_never_trigger_rotation() {
    isolated(|db| {
        let at = Utc.with_ymd_and_hms(2026, 1, 1, 12, 0, 0).unwrap();
        periodic(db, at).unwrap();
        let old = list_backups().unwrap().remove(0);
        crate::db::update_device_prefs(|prefs| prefs.backup_retention_days = Some(0)).unwrap();
        let today = at + chrono::Duration::days(80);
        assert!(periodic(db, today).is_err());
        assert!(Path::new(&old.path).is_file());
        assert_eq!(list_backups().unwrap().len(), 2);
        set_backup_retention(7, true, true).unwrap();
        db.conn.execute_batch("DROP TABLE tasks").unwrap();
        assert!(periodic(db, today + chrono::Duration::days(1)).is_err());
        assert!(Path::new(&old.path).is_file());
        assert_eq!(list_backups().unwrap().len(), 2);
    });
}

#[test]
fn failed_activation_keeps_the_live_database_and_removes_the_staging_profile() {
    isolated(|db| {
        let file = create_manual_backup(db).unwrap();
        db.create_task_in_list("still here", None, true).unwrap();
        let draft = preview(db, &file.path).unwrap();
        let marker = paths::current_workspace_path().unwrap();
        let prior = fs::read(&marker).unwrap();
        // Simulate a missing/unreadable workspace marker at the last commit step.
        fs::write(&marker, "incomplete").unwrap();
        assert!(restore(db, &file.path, &draft.token).is_err());
        assert_eq!(db.task_count().unwrap(), 1);
        assert_eq!(
            fs::read_dir(paths::data_root().unwrap().join("profiles"))
                .unwrap()
                .count(),
            1
        );
        fs::write(marker, prior).unwrap();
        assert_eq!(Database::open().unwrap().task_count().unwrap(), 1);
    })
}

#[test]
fn upgrade_stops_if_the_safety_snapshot_cannot_be_created() {
    isolated(|db| {
        db.conn
            .execute("UPDATE meta SET value='5' WHERE key='schema_version'", [])
            .unwrap();
        fs::write(
            paths::data_root().unwrap().join("backups"),
            "not a directory",
        )
        .unwrap();
        assert!(Database::open().is_err());
        let stored: String = db
            .conn
            .query_row(
                "SELECT value FROM meta WHERE key='schema_version'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored, "5");
    })
}

#[test]
fn upgrade_preserves_the_pre_migration_schema() {
    isolated(|db| {
        db.create_task_in_list("old task", None, true).unwrap();
        db.conn
            .execute("UPDATE meta SET value='5' WHERE key='schema_version'", [])
            .unwrap();
        let reopened = Database::open().unwrap();
        assert_eq!(reopened.task_count().unwrap(), 1);
        let files = list_backups().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].kind, "upgrade");
        assert_eq!(files[0].schema_version, 5);
        assert_eq!(files[0].task_count, 1);
    })
}
