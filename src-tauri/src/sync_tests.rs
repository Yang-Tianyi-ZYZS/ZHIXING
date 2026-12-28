use super::*;
use crate::m1::TaskPatch;
use crate::trash::FocusChange;
use std::env;
struct TestHome(PathBuf);
impl Drop for TestHome {
    fn drop(&mut self) {
        unsafe {
            env::remove_var("ZHIXING_DATA_DIR");
            env::remove_var("ZHIXING_PROFILE");
        }
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn exercise(f: impl FnOnce(Shared, Shared, PathBuf)) {
    let _lock = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    let root = TestHome(env::temp_dir().join(format!("zhixing-sync-{}", uid())));
    let open = |n: &str| {
        unsafe {
            env::set_var("ZHIXING_PROFILE", "test");
            env::set_var("ZHIXING_DATA_DIR", root.0.join(n));
        }
        Arc::new(Mutex::new(Database::open().unwrap()))
    };
    let a = open("a");
    let b = open("b");
    let p = root.0.join("exchange");
    fs::create_dir_all(&p).unwrap();
    f(a, b, p)
}
fn poll(d: &Shared) {
    tick(d, &mut Cache::new()).unwrap();
}
fn pair(a: &Shared, b: &Shared, p: &Path) {
    connect(a, p.into(), String::new()).unwrap();
    connect(b, p.into(), manifest(p).unwrap().library).unwrap();
    poll(b);
    poll(a);
    assert!(status(a).unwrap().problem.is_none());
    assert!(status(b).unwrap().problem.is_none());
}
fn task(d: &Shared) -> String {
    d.lock()
        .unwrap()
        .create_task_in_list("初稿", None, true)
        .unwrap()
        .id
}
fn edit(d: &Shared, id: &str, value: &str) {
    d.lock()
        .unwrap()
        .patch_task(
            id,
            TaskPatch {
                notes: Some(value.into()),
                ..Default::default()
            },
        )
        .unwrap();
}
fn count(d: &Shared, view: &str) -> usize {
    d.lock()
        .unwrap()
        .query_tasks(view, None, None)
        .unwrap()
        .len()
}
fn equal(a: &Shared, b: &Shared) {
    assert_eq!(
        wire_rows::snapshot(&a.lock().unwrap()).unwrap(),
        wire_rows::snapshot(&b.lock().unwrap()).unwrap()
    );
}

fn record_focus(d: &Database, key: &str, title: &str) {
    let fields = Fields::from([(
        "session".into(),
        serde_json::json!(["2026-12-20T10:00", title, 1500, 1]),
    )]);
    wire_rows::apply(d, key, &fields).unwrap();
}

#[test]
fn focus_only_checks_confirmation_backs_up_and_preserves_deleted_tasks() {
    exercise(|_, b, _| {
        let task_id = task(&b);
        let mut d = b.lock().unwrap();
        d.delete_task(&task_id).unwrap();
        let old = d.trash_preview().unwrap();
        assert_eq!(old.task_ids, [task_id.clone()]);
        assert!(d.clear_selection(&old.token, false, FocusChange::Clear).is_err());
        let key = format!("e/{}", uid());
        record_focus(&d, &key, "不应再次出现");
        assert!(d.clear_selection(&old.token, false, FocusChange::Clear).is_err());
        let before = d.trash_preview().unwrap();
        assert_eq!((before.focus, before.named_focus), (1, 1));
        let backup = d.clear_selection(&before.token, false, FocusChange::Anonymize).unwrap();
        let original = rusqlite::Connection::open(&backup.path).unwrap();
        let title: String = original.query_row("SELECT title FROM focus_history", [], |r| r.get(0)).unwrap();
        assert_eq!(title, "不应再次出现");
        record_focus(&d, &key, "不应再次出现");
        let anonymous = d.trash_preview().unwrap();
        assert_eq!((anonymous.focus, anonymous.named_focus, anonymous.tasks), (1, 0, 1));
        assert!(d.clear_selection(&before.token, false, FocusChange::Clear).is_err());
        assert_eq!(
            wire_rows::snapshot(&d).unwrap()[&key]["redacted"],
            serde_json::json!(["2026-12-20T10:00", 1500, 1])
        );
        d.clear_selection(&anonymous.token, false, FocusChange::Clear).unwrap();
        *d = Database::open().unwrap();
        record_focus(&d, &key, "不应再次出现");
        let after = d.trash_preview().unwrap();
        assert_eq!((after.focus, after.tasks), (0, 1));
        assert!(d.get_task(&task_id).is_ok());
        assert_eq!(wire_rows::snapshot(&d).unwrap()[&key]["purged"], Value::from(1));
    });
}

#[test]
fn focus_new_baseline_includes_only_markers_and_anonymous_durations() {
    exercise(|a, b, p| {
        let gone = format!("e/{}", uid());
        let kept = format!("e/{}", uid());
        {
            let mut d = a.lock().unwrap();
            record_focus(&d, &gone, "机密甲");
            let preview = d.trash_preview().unwrap();
            d.clear_selection(&preview.token, false, FocusChange::Clear).unwrap();
            record_focus(&d, &kept, "机密乙");
            let preview = d.trash_preview().unwrap();
            d.clear_selection(&preview.token, false, FocusChange::Anonymize).unwrap();
        }
        pair(&a, &b, &p);
        equal(&a, &b);
        let (m, base) = inspect(&p).unwrap().unwrap();
        assert_eq!((m.version, base.version), (4, 4));
        assert!(!serde_json::to_string(&base).unwrap().contains("机密"));
        assert!(base.rows[&gone].contains_key("purged"));
        assert!(base.rows[&kept].contains_key("redacted"));
        let legacy = Batch {
            version: 2,
            library: m.library,
            device: uid(),
            number: 1,
            seen: Vector::from([(m.owner, 1)]),
            at: now_utc(),
            rows: [gone, kept].into_iter().map(|key| {
                (key, Fields::from([(
                    "session".into(),
                    serde_json::json!(["2026-12-20T10:00", "机密旧记录", 1500, 1]),
                )]))
            }).collect(),
        };
        let mut d = b.lock().unwrap();
        let mut ledger = Ledger::load(&d).unwrap();
        ledger.receive(&mut d, &legacy).unwrap();
        assert_eq!(wire_rows::snapshot(&d).unwrap(), base.rows);
        assert!(!serde_json::to_string(&ledger.versions).unwrap().contains("机密"));
    });
}

#[test]
fn focus_clearing_wins_against_offline_anonymization_but_keeps_unseen_sessions() {
    exercise(|a, b, p| {
        let task_id = task(&a);
        let known = format!("e/{}", uid());
        let later = format!("e/{}", uid());
        record_focus(&a.lock().unwrap(), &known, "离线敏感标题");
        pair(&a, &b, &p);
        {
            let mut d = a.lock().unwrap();
            let mut ledger = Ledger::load(&d).unwrap();
            ledger.paused = true;
            ledger.save(&d).unwrap();
            d.delete_task(&task_id).unwrap();
            let before = d.trash_preview().unwrap();
            d.clear_selection(&before.token, true, FocusChange::Clear).unwrap();
            let mut queued = Ledger::load(&d).unwrap();
            assert_eq!(queued.outbox.last().unwrap().version, 4);
            queued.paused = false;
            queued.save(&d).unwrap();
        }
        {
            let mut d = b.lock().unwrap();
            let before = d.trash_preview().unwrap();
            d.clear_selection(&before.token, false, FocusChange::Anonymize).unwrap();
            record_focus(&d, &later, "另一段专注");
        }
        poll(&b);
        poll(&a);
        poll(&b);
        poll(&a);
        equal(&a, &b);
        for peer in [&a, &b] {
            assert!(status(peer).unwrap().problem.is_none());
            let d = peer.lock().unwrap();
            let rows = wire_rows::snapshot(&d).unwrap();
            assert_eq!(rows[&known]["purged"], 1);
            assert_eq!(rows[&later]["session"][1], "另一段专注");
            assert!(d.was_purged_task(&task_id).unwrap());
            assert_eq!(d.trash_preview().unwrap().focus, 1);
            assert!(!serde_json::to_string(&Ledger::load(&d).unwrap().versions).unwrap().contains("离线敏感标题"));
        }
    });
}

#[test]
fn focus_redaction_propagates_and_old_protocol_cannot_drop_titles_or_history() {
    exercise(|a, b, p| {
        let key = format!("e/{}", uid());
        record_focus(&a.lock().unwrap(), &key, "仅在旧备份中保留");
        pair(&a, &b, &p);
        {
            let mut d = a.lock().unwrap();
            let before = d.trash_preview().unwrap();
            d.clear_selection(&before.token, false, FocusChange::Anonymize).unwrap();
            let mut old = Ledger::load(&d).unwrap().outbox.pop().unwrap();
            old.version = 3;
            let peer = b.lock().unwrap();
            assert!(Ledger::load(&peer).unwrap().merge(&old).is_err());
            old.rows.insert(key.clone(), Fields::from([("purged".into(), Value::from(1))]));
            assert!(Ledger::load(&peer).unwrap().merge(&old).is_err());
        }
        poll(&a);
        poll(&b);
        equal(&a, &b);
        let d = b.lock().unwrap();
        let after = d.trash_preview().unwrap();
        assert_eq!((after.focus, after.named_focus), (1, 0));
        assert!(wire_rows::snapshot(&d).unwrap()[&key].contains_key("redacted"));
    });
}

#[test]
fn sync_preview_tracks_private_rows_and_rejects_changed_consent() {
    exercise(|a, b, p| {
        let id = task(&a);
        let first = preview_folder(&a, p.clone()).unwrap();
        assert_eq!((first.local_tasks, first.local_focus), (1, 0));
        edit(&a, &id, "updated after review");
        assert!(connect_checked(&a, p.clone(), String::new(), &first.confirmation).is_err());
        assert!(!p.join("manifest.json").exists());
        a.lock().unwrap().conn.execute(
            "INSERT INTO focus_history VALUES(?1,'2026-12-20T10:00','test',1500,1)", [uid()]
        ).unwrap();
        let screen = preview_folder(&a, p.clone()).unwrap();
        assert_eq!(screen.local_focus, 1);
        assert!(connect_checked(&a, p.clone(), String::new(), "").is_err());
        connect_checked(&a, p.clone(), String::new(), &screen.confirmation).unwrap();
        let other = preview_folder(&b, p.clone()).unwrap();
        assert_eq!((other.tasks, other.focus, other.local_tasks), (1, 1, 0));
        b.lock().unwrap().conn.execute(
            "INSERT INTO focus_history VALUES(?1,'2026-12-20T10:00','other',60,0)", [uid()]
        ).unwrap();
        assert!(connect_checked(&b, p.clone(), other.library, &other.confirmation).is_err());
        assert!(status(&b).unwrap().library.is_empty());
        let new = preview_folder(&b, p).unwrap();
        assert_eq!((new.local_lists, new.local_tasks, new.local_focus), (0, 0, 1));
    })
}

#[cfg(target_os = "linux")]
#[test]
fn sync_does_not_follow_links_to_missing_or_external_files() {
    use std::os::unix::fs::symlink;
    exercise(|_, _, p| {
        let file = p.join("manifest.json");
        let elsewhere = p.with_file_name("unrelated");
        symlink(&elsewhere, &file).unwrap();
        assert!(regular_entry(&file).is_err());
        assert!(inspect(&p).is_err());
        assert!(publish(&p, "manifest.json", b"test").is_err());
        assert!(!elsewhere.exists());
        fs::write(&elsewhere, b"test").unwrap();
        assert!(regular_entry(&file).is_err());
        assert!(read(&file).is_err());
    })
}

#[cfg(target_os = "linux")]
#[test]
fn sync_cannot_follow_an_existing_link_or_a_replaced_folder() {
    use std::os::unix::fs::symlink;
    exercise(|a, _, p| {
        connect(&a, p.clone(), String::new()).unwrap();
        let moved = p.with_file_name("moved");
        fs::rename(&p, &moved).unwrap();
        symlink(&moved, &p).unwrap();
        assert!(folder(p.to_str().unwrap()).is_err());
        task(&a);
        poll(&a);
        assert!(status(&a).unwrap().problem.is_some());
        assert_eq!(fs::read_dir(&moved).unwrap().count(), 2);
    })
}

#[test]
fn calendars_are_excluded_from_sync_baselines_and_incremental_edits() {
    use crate::calendars::{read_calendars, tests::sample};
    exercise(|a, b, p| {
        let id = task(&a);
        let local = sample();
        let other = sample();
        let before = wire_rows::snapshot(&a.lock().unwrap()).unwrap();
        a.lock().unwrap().replace_calendars(&local).unwrap();
        assert_eq!(wire_rows::snapshot(&a.lock().unwrap()).unwrap(), before);
        pair(&a, &b, &p);
        assert_eq!(inspect(&p).unwrap().unwrap().1.rows, before);
        assert!(read_calendars(&b.lock().unwrap().conn).unwrap().is_empty());
        b.lock().unwrap().replace_calendars(&other).unwrap();
        a.lock().unwrap().replace_calendars(&[]).unwrap();
        let initial_count = fs::read_dir(&p).unwrap().count();
        poll(&a);
        poll(&b);
        assert_eq!(fs::read_dir(&p).unwrap().count(), initial_count);
        edit(&b, &id, "任务仍可同步");
        poll(&b);
        poll(&a);
        equal(&a, &b);
        assert_eq!(a.lock().unwrap().get_task(&id).unwrap().notes, "任务仍可同步");
        assert!(read_calendars(&a.lock().unwrap().conn).unwrap().is_empty());
        assert_eq!(read_calendars(&b.lock().unwrap().conn).unwrap(), other);
    });
}

#[test]
fn trash_detects_stale_confirmation_and_unavailable_backup() {
    exercise(|a, _, _| {
        let first = task(&a);
        let second = task(&a);
        let mut d = a.lock().unwrap();
        d.delete_task(&first).unwrap();
        let before = d.trash_preview().unwrap();
        assert_eq!((before.tasks, before.projects), (1, 0));
        d.restore_task(&first).unwrap();
        d.delete_task(&second).unwrap();
        assert!(d.empty_trash(&before.token).is_err());
        assert_eq!(d.query_tasks("trash", None, None).unwrap()[0].id, second);
        let next = d.trash_preview().unwrap();
        let root = crate::paths::data_root().unwrap();
        fs::write(root.join("backups"), "not a directory").unwrap();
        let err = d.empty_trash(&next.token).unwrap_err();
        assert!(err.to_string().contains("备份失败"));
        assert_eq!(d.query_tasks("trash", None, None).unwrap()[0].id, second);
        assert!(!d.was_purged_task(&second).unwrap());
    })
}

#[test]
fn trash_deletes_only_confirmed_content_and_keeps_history() {
    exercise(|_, b, _| {
        let mut d = b.lock().unwrap();
        let id = d.create_list("移除项目", None).unwrap().id;
        let survivor = d.create_task_in_list("保留", Some(&id), true).unwrap().id;
        d.add_step(&survivor, "仍在执行").unwrap();
        d.complete_task(&survivor).unwrap();
        d.remove_group(&id, false, 1).unwrap();
        let other = d.create_list("一起删除", None).unwrap().id;
        let gone = d
            .create_task_in_list("移除", Some(&other), true)
            .unwrap()
            .id;
        d.add_step(&gone, "步骤").unwrap();
        d.patch_task(
            &gone,
            TaskPatch {
                remind_at: Some("2032-12-01T10:00".into()),
                ..Default::default()
            },
        )
        .unwrap();
        d.conn
            .execute(
                "INSERT INTO focus_history VALUES(?1,'2026-12-20T10:00','历史',1500,1)",
                [uid()],
            )
            .unwrap();
        d.remove_group(&other, true, 1).unwrap();
        let preview = d.trash_preview().unwrap();
        assert_eq!((preview.tasks, preview.projects), (1, 2));
        let backup = d.empty_trash(&preview.token).unwrap();
        let old = rusqlite::Connection::open(&backup.path).unwrap();
        assert_eq!(
            old.query_row(
                "SELECT count(*) FROM tasks WHERE deleted_at IS NOT NULL",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        *d = Database::open().unwrap();
        let kept = d.get_task(&survivor).unwrap();
        assert_eq!(kept.list_id, d.inbox_id);
        assert!(kept.in_today && kept.completed && kept.steps.len() == 1);
        assert!(d.removed_groups().unwrap().is_empty());
        assert!(d.query_tasks("trash", None, None).unwrap().is_empty());
        assert!(d.get_task(&gone).is_err());
        assert!(d.was_purged_task(&gone).unwrap());
        assert!(d.restore_group(&id).is_err());
        assert!(d.restore_task(&gone).is_err());
        let number = |sql| d.conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(
            number("SELECT count(*) FROM tasks WHERE removed_from IS NOT NULL"),
            0
        );
        assert_eq!(number("SELECT count(*) FROM reminder_jobs"), 0);
        assert_eq!(number("SELECT count(*) FROM steps"), 1);
        assert_eq!(number("SELECT count(*) FROM today_selections"), 1);
        assert_eq!(number("SELECT count(*) FROM focus_history"), 1);
        assert_eq!(number("SELECT count(*) FROM pragma_foreign_key_check"), 0);
    })
}

#[test]
fn trash_keeps_recurrence_terminal_after_reopen() {
    exercise(|a, _, _| {
        let parent = task(&a);
        let mut d = a.lock().unwrap();
        d.patch_task(
            &parent,
            TaskPatch {
                due_date: Some("2030-10-03".into()),
                repeat_rule: Some("daily".into()),
                ..Default::default()
            },
        )
        .unwrap();
        d.complete_task(&parent).unwrap();
        let next = d.query_tasks("all", None, None).unwrap()[0].id.clone();
        d.delete_task(&next).unwrap();
        let preview = d.trash_preview().unwrap();
        d.empty_trash(&preview.token).unwrap();
        d.reopen_task(&parent).unwrap();
        d.complete_task(&parent).unwrap();
        assert!(d.query_tasks("all", None, None).unwrap().is_empty());
        assert!(d.get_task(&next).is_err());
        assert_eq!(d.query_tasks("completed", None, None).unwrap().len(), 1);
    });
}

#[test]
fn trash_survives_legacy_offline_restore_step_edits_and_replay() {
    exercise(|a, b, p| {
        let id = task(&a);
        let step = a.lock().unwrap().add_step(&id, "步骤").unwrap().steps[0]
            .id
            .clone();
        a.lock().unwrap().delete_task(&id).unwrap();
        pair(&a, &b, &p);
        {
            let mut d = a.lock().unwrap();
            let mut ledger = Ledger::load(&d).unwrap();
            ledger.paused = true;
            ledger.save(&d).unwrap();
            let before = d.trash_preview().unwrap();
            d.empty_trash(&before.token).unwrap();
            let mut paused = Ledger::load(&d).unwrap();
            assert_eq!(paused.outbox.last().unwrap().version, 3);
            paused.paused = false;
            paused.save(&d).unwrap();
        }
        {
            let mut d = b.lock().unwrap();
            d.restore_task(&id).unwrap();
            d.update_step(
                &step,
                StepPatch {
                    title: Some("离线步骤".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            d.add_step(&id, "离线新增").unwrap();
            d.set_today(&id, false).unwrap();
        }
        edit(&b, &id, "离线恢复");
        poll(&b);
        // The other computer already published its restore in the 0.4.x format.
        let previous = format!("{}.2.json", status(&b).unwrap().device);
        let b_packet = packet(&p.join(previous), &status(&b).unwrap().library).unwrap();
        assert_eq!(b_packet.batch.version, 2);
        assert!(b_packet.batch.rows.contains_key(&format!("b/{id}")));
        poll(&a);
        poll(&b);
        poll(&a);
        for device in [&a, &b] {
            assert_eq!(count(device, "all"), 0);
            assert_eq!(count(device, "trash"), 0);
            let s = status(device).unwrap();
            assert!(s.problem.is_none() && s.conflicts.is_empty());
            let d = device.lock().unwrap();
            assert!(d.was_purged_task(&id).unwrap());
            let ledger = Ledger::load(&d).unwrap();
            assert!(
                !serde_json::to_string(&ledger.versions)
                    .unwrap()
                    .contains("离线")
            );
        }
        equal(&a, &b);
    });
}

#[test]
fn trash_purged_project_preserves_late_peer_tasks() {
    exercise(|a, b, p| {
        let group = a.lock().unwrap().create_list("临时项目", None).unwrap().id;
        pair(&a, &b, &p);
        let late = b
            .lock()
            .unwrap()
            .create_task_in_list("另一台设备创建", Some(&group), true)
            .unwrap()
            .id;
        {
            let mut d = a.lock().unwrap();
            d.remove_group(&group, true, 0).unwrap();
            let preview = d.trash_preview().unwrap();
            d.empty_trash(&preview.token).unwrap();
        }
        poll(&b);
        poll(&a);
        poll(&b);
        poll(&a);
        equal(&a, &b);
        for device in [&a, &b] {
            assert!(status(device).unwrap().problem.is_none());
            let d = device.lock().unwrap();
            let item = d.get_task(&late).unwrap();
            assert_eq!(item.list_id, d.inbox_id);
            assert!(item.in_today);
            assert!(d.removed_groups().unwrap().is_empty());
        }
    });
}
#[test]
fn trash_migrates_v5_and_exports_only_markers_for_a_new_library() {
    exercise(|a, b, p| {
        let id = task(&b);
        {
            let mut d = b.lock().unwrap();
            d.delete_task(&id).unwrap();
            d.conn
                .execute_batch(
                    "DROP TABLE purged; UPDATE meta SET value='5' WHERE key='schema_version';",
                )
                .unwrap();
            *d = Database::open().unwrap();
            let preview = d.trash_preview().unwrap();
            assert_eq!(preview.tasks, 1);
            d.empty_trash(&preview.token).unwrap();
        }
        pair(&b, &a, &p);
        equal(&a, &b);
        let (manifest, batch) = inspect(&p).unwrap().unwrap();
        assert_eq!((manifest.version, batch.version), (3, 3));
        assert_eq!(batch.rows.len(), 1);
        assert_eq!(
            batch.rows[&format!("b/{id}")],
            Fields::from([("purged".into(), Value::from(1))])
        );
        assert!(a.lock().unwrap().was_purged_task(&id).unwrap());
        assert!(a.lock().unwrap().get_task(&id).is_err());
    });
}

#[test]
fn trash_rolls_back_all_deletions_if_sync_journal_cannot_commit() {
    exercise(|a, b, p| {
        let id = task(&a);
        a.lock().unwrap().add_step(&id, "步骤").unwrap();
        pair(&a, &b, &p);
        let mut d = a.lock().unwrap();
        d.delete_task(&id).unwrap();
        let focus = format!("e/{}", uid());
        record_focus(&d, &focus, "原始专注记录");
        let before = d.trash_preview().unwrap();
        d.conn
            .execute_batch(
                "CREATE TEMP TRIGGER protect_journal BEFORE INSERT ON sync_local
              BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;",
            )
            .unwrap();
        assert!(d.clear_selection(&before.token, true, FocusChange::Clear).is_err());
        assert!(d.clear_selection(&before.token, false, FocusChange::Anonymize).is_err());
        assert_eq!(wire_rows::snapshot(&d).unwrap()[&focus]["session"][1], "原始专注记录");
        assert_eq!(d.trash_preview().unwrap().token, before.token);
        assert!(!d.was_purged_task(&id).unwrap());
        assert_eq!(d.get_task(&id).unwrap().steps.len(), 1);
        assert!(d.get_task(&id).unwrap().in_today);
        assert!(Ledger::load(&d).unwrap().outbox.is_empty());
    });
}
#[test]
fn groups_keep_completed_steps_and_protect_inbox() {
    exercise(|a, _, _| {
        let mut d = a.lock().unwrap();
        let inbox = d.inbox_id.clone();
        assert!(d.remove_group(&inbox, true, 0).is_err());
        let l = d.create_list("项目", None).unwrap().id;
        d.set_list_project(&l, true).unwrap();
        let old = d
            .create_task_in_list("早已删除", Some(&l), true)
            .unwrap()
            .id;
        d.delete_task(&old).unwrap();
        let t = d.create_task_in_list("有步骤", Some(&l), true).unwrap().id;
        d.add_step(&t, "步骤一").unwrap();
        d.complete_task(&t).unwrap();
        let active = d.create_task_in_list("进行中", Some(&l), true).unwrap().id;
        d.patch_task(
            &active,
            TaskPatch {
                remind_at: Some("2032-12-01T10:00".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(d.remove_group(&l, true, 1).is_err());
        d.remove_group(&l, false, 2).unwrap();
        assert_eq!(d.get_task(&t).unwrap().list_id, inbox);
        assert_eq!(d.removed_groups().unwrap().len(), 1);
        d.restore_group(&l).unwrap();
        assert_eq!(d.get_task(&t).unwrap().list_id, l);
        d.remove_group(&l, true, 2).unwrap();
        assert_eq!(d.query_tasks("trash", None, None).unwrap().len(), 3);
        let pending = |d: &Database| {
            d.conn
                .query_row(
                    "SELECT count(*) FROM reminder_jobs WHERE status='pending'",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap()
        };
        assert_eq!(pending(&d), 0);
        d.restore_task(&t).unwrap();
        d.restore_group(&l).unwrap();
        assert_eq!(d.query_tasks("trash", None, None).unwrap().len(), 1);
        let item = d.get_task(&t).unwrap();
        assert!(item.completed && item.in_today && item.steps.len() == 1 && item.list_id == inbox);
        assert_eq!(pending(&d), 1);
    })
}
#[test]
fn offline_changes_merge_resolve_and_do_not_resurrect() {
    exercise(|a, b, p| {
        let id = task(&a);
        task(&b);
        a.lock().unwrap().add_step(&id, "复核").unwrap();
        a.lock()
            .unwrap()
            .conn
            .execute(
                "INSERT INTO focus_history VALUES(?1,'2026-12-20T10:00','读书',1500,1)",
                [uid()],
            )
            .unwrap();
        pair(&a, &b, &p);
        equal(&a, &b);
        assert_eq!(count(&b, "today"), 2);
        edit(&a, &id, "文本甲");
        b.lock()
            .unwrap()
            .patch_task(
                &id,
                TaskPatch {
                    progress: Some(60),
                    ..Default::default()
                },
            )
            .unwrap();
        poll(&a);
        poll(&b);
        poll(&a);
        equal(&a, &b);
        let row = a.lock().unwrap().get_task(&id).unwrap();
        assert!(row.notes == "文本甲" && row.progress == 60);
        assert!(status(&b).unwrap().conflicts.is_empty());
        edit(&a, &id, "A");
        edit(&b, &id, "B");
        poll(&b);
        poll(&a);
        poll(&b);
        let conflicts = status(&a).unwrap().conflicts;
        assert_eq!(conflicts.len(), 1);
        let token = &conflicts[0].token;
        assert_eq!(token, &status(&b).unwrap().conflicts[0].token);
        let mut d = a.lock().unwrap();
        let mut s = Ledger::load(&d).unwrap();
        s.resolve(&mut d, token, 0, Some("合并".into())).unwrap();
        drop(d);
        poll(&a);
        poll(&b);
        assert_eq!(b.lock().unwrap().get_task(&id).unwrap().notes, "合并");
        assert!(status(&b).unwrap().conflicts.is_empty());
        a.lock().unwrap().delete_task(&id).unwrap();
        edit(&b, &id, "离线修改");
        poll(&a);
        poll(&b);
        poll(&a);
        assert_eq!(count(&b, "trash"), 1);
        b.lock().unwrap().restore_task(&id).unwrap();
        poll(&b);
        poll(&a);
        assert_eq!(a.lock().unwrap().get_task(&id).unwrap().notes, "离线修改");
        equal(&a, &b);
    })
}
#[test]
fn baseline_required_gaps_and_wrong_folder_are_safe() {
    exercise(|a, b, p| {
        let id = task(&a);
        connect(&a, p.clone(), String::new()).unwrap();
        let other = p.with_file_name("second");
        fs::create_dir(&other).unwrap();
        let copy = |file: &str| {
            fs::copy(p.join(file), other.join(file)).unwrap();
        };
        copy("manifest.json");
        assert!(inspect(&other).is_err());
        let who = status(&a).unwrap().device;
        edit(&a, &id, "第二");
        poll(&a);
        edit(&a, &id, "第三");
        poll(&a);
        copy(&format!("{who}.3.json"));
        copy("baseline.json");
        connect(&b, other.clone(), manifest(&p).unwrap().library).unwrap();
        poll(&b);
        assert!(status(&b).unwrap().problem.unwrap().contains("前序"));
        assert_eq!(b.lock().unwrap().get_task(&id).unwrap().notes, "");
        copy(&format!("{who}.2.json"));
        poll(&b);
        poll(&b);
        equal(&a, &b);
        assert!(connect(&b, p.with_file_name("a"), String::new()).is_err());
        let base = other.join("baseline.json");
        fs::write(base, b"broken").unwrap();
        edit(&b, &id, "本地");
        poll(&b);
        assert_eq!(status(&b).unwrap().pending, 1);
        copy("baseline.json");
        poll(&b);
        assert_eq!(status(&b).unwrap().pending, 0);
        fs::write(other.join(format!("{who}.2.json")), b"broken").unwrap();
        poll(&b);
        assert!(status(&b).unwrap().problem.is_some());
        assert_eq!(count(&b, "all"), 1);
    })
}
#[test]
fn outbox_survives_restart_and_replay() {
    exercise(|a, b, p| {
        pair(&a, &b, &p);
        let id = task(&b);
        let away = p.with_file_name("offline");
        fs::rename(&p, &away).unwrap();
        poll(&b);
        assert_eq!(status(&b).unwrap().pending, 1);
        fs::rename(away, &p).unwrap();
        let mut d = b.lock().unwrap();
        let s = Ledger::load(&d).unwrap();
        let batch = &s.outbox[0];
        publish(&p, &batch.file(), &batch.bytes().unwrap()).unwrap();
        *d = Database::open().unwrap();
        drop(d);
        poll(&b);
        poll(&a);
        poll(&a);
        assert_eq!(count(&a, "all"), 1);
        assert_eq!(status(&b).unwrap().pending, 0);
        assert_eq!(a.lock().unwrap().get_task(&id).unwrap().title, "初稿");
    })
}

// Split a small fixture at arbitrary byte boundaries (including inside UTF-8)
// to exercise the same on-disk format as a large production packet.
fn split_fixture(dir: &Path, name: &str) -> PartIndex {
    let path = dir.join(name);
    let original = fs::read(&path).unwrap();
    let legacy: Packet = serde_json::from_slice(&original).unwrap();
    assert_eq!(original, serde_json::to_vec(&legacy).unwrap());
    fs::rename(&path, dir.join(format!("{name}.original"))).unwrap();
    publish_packet(dir, name, &original, 199).unwrap();
    // Replaying a publication must never change an existing file.
    publish_packet(dir, name, &original, 199).unwrap();
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

#[test]
fn multipart_baseline_requires_every_part_before_joining() {
    exercise(|a, b, p| {
        let id = task(&a);
        edit(&a, &id, &"中文📝".repeat(64));
        connect(&a, p.clone(), String::new()).unwrap();
        let library = manifest(&p).unwrap().library;
        let index = split_fixture(&p, "baseline.json");
        let missed = p.join(index.name(1));
        let held = p.with_file_name("pending");
        fs::rename(&missed, &held).unwrap();
        assert!(connect(&b, p.clone(), library.clone()).is_err());
        assert!(status(&b).unwrap().library.is_empty());
        assert_eq!(count(&b, "all"), 0);
        fs::rename(&held, &missed).unwrap();
        connect(&b, p.clone(), library).unwrap();
        poll(&b);
        poll(&a);
        equal(&a, &b);
    });
}

#[test]
fn multipart_incomplete_or_corrupt_commit_never_applies_partial_rows() {
    exercise(|a, b, p| {
        pair(&a, &b, &p);
        let id = task(&a);
        a.lock().unwrap().add_step(&id, "原子提交").unwrap();
        edit(&a, &id, &"分片测试📝".repeat(64));
        poll(&a);
        let name = format!("{}.2.json", status(&a).unwrap().device);
        let index = split_fixture(&p, &name);
        edit(&a, &id, "依赖分片的下一批");
        poll(&a);
        let mut cache = Cache::new();
        let missing = p.join(index.name(0));
        let held = p.with_file_name("pending");
        fs::rename(&missing, &held).unwrap();
        assert!(!tick(&b, &mut cache).unwrap());
        assert_eq!(count(&b, "all"), 0);
        assert!(status(&b).unwrap().problem.is_some());
        fs::write(&missing, vec![b'x'; index.part_bytes]).unwrap();
        assert!(!tick(&b, &mut cache).unwrap());
        assert_eq!(count(&b, "all"), 0);
        fs::copy(&held, &missing).unwrap();
        assert!(tick(&b, &mut cache).unwrap());
        assert!(status(&b).unwrap().problem.is_none());
        equal(&a, &b);
        // An unchanged JSON index is insufficient to cache missing parts.
        fs::rename(&missing, p.with_file_name("missing-again")).unwrap();
        assert!(!tick(&b, &mut cache).unwrap());
        assert!(status(&b).unwrap().problem.is_some());
        fs::copy(&held, &missing).unwrap();
        assert!(!tick(&b, &mut cache).unwrap());
        assert!(status(&b).unwrap().problem.is_none());
        equal(&a, &b);
    });
}

#[test]
fn legacy_oversize_outbox_drains_in_order_without_rewriting_history() {
    exercise(|a, b, p| {
        let id = task(&b);
        pair(&a, &b, &p);
        // The wire limit is bytes of escaped JSON, not UI characters.
        // Each control character contributes six bytes to the serialized note.
        edit(&b, &id, &"\u{1}".repeat(MAX as usize / 6 + 1));
        let (name, digest) = {
            let mut d = b.lock().unwrap();
            let mut s = Ledger::load(&d).unwrap();
            assert!(s.capture(&d, false).unwrap());
            s.problem = Some("本批数据超过 32 MB，已暂停写入。".into());
            s.save(&d).unwrap();
            let name = s.outbox[0].file();
            let digest = s.receipts[&name].clone();
            drop(s);
            *d = Database::open().unwrap();
            (name, digest)
        };
        edit(&b, &id, "恢复后继续同步");
        poll(&b);
        let after = status(&b).unwrap();
        assert_eq!(after.pending, 0);
        assert!(after.problem.is_none());
        let index: PartIndex = serde_json::from_slice(&read(&p.join(&name)).unwrap()).unwrap();
        assert_eq!(index.count().unwrap(), 2);
        assert_eq!(index.part_bytes, MAX as usize);
        for i in 0..2 {
            assert!(fs::metadata(p.join(index.name(i))).unwrap().len() <= MAX);
        }
        poll(&a);
        assert!(status(&a).unwrap().problem.is_none());
        assert_eq!(
            Ledger::load(&a.lock().unwrap()).unwrap().receipts[&name],
            digest
        );
        equal(&a, &b);
    });
}

#[test]
fn multipart_index_rejects_invalid_names_and_unbounded_counts() {
    let mut index = PartIndex {
        parts_version: 1,
        sha256: "a".repeat(64),
        bytes: MAX as usize + 1,
        part_bytes: MAX as usize,
    };
    assert_eq!(index.count().unwrap(), 2);
    index.sha256.replace_range(..3, "../");
    assert!(index.count().is_err());
    index.sha256 = "a".repeat(64);
    index.part_bytes = 0;
    assert!(index.count().is_err());
    index.part_bytes = MAX as usize + 1;
    assert!(index.count().is_err());
    index.part_bytes = 1;
    index.bytes = usize::MAX;
    assert!(index.count().is_err());
}

#[test]
fn full_journal_drains_only_committed_batches_before_retrying_local_edits() {
    exercise(|a, b, p| {
        let local = task(&a);
        let remote = task(&b);
        pair(&a, &b, &p);
        edit(&a, &local, "已经入队");
        {
            let d = a.lock().unwrap();
            let mut s = Ledger::load(&d).unwrap();
            assert!(s.capture(&d, false).unwrap());
            s.save(&d).unwrap();
            d.conn
                .execute_batch(
                    "CREATE TEMP TRIGGER full_journal BEFORE INSERT ON sync_local
                 WHEN json_array_length(NEW.data, '$.outbox') > 1
                 BEGIN SELECT RAISE(ABORT, 'simulated size limit'); END;",
                )
                .unwrap();
        }
        edit(&a, &local, "本机最新修改");
        edit(&b, &remote, "另一台设备的修改");
        poll(&b);
        let mut cache = Cache::new();
        assert!(!tick(&a, &mut cache).unwrap());
        let s = status(&a).unwrap();
        assert_eq!(s.pending, 0);
        assert!(s.problem.unwrap().contains("尚未入队"));
        assert_eq!(
            a.lock().unwrap().get_task(&local).unwrap().notes,
            "本机最新修改"
        );
        assert!(
            a.lock()
                .unwrap()
                .get_task(&remote)
                .unwrap()
                .notes
                .is_empty()
        );
        poll(&b);
        assert_eq!(
            b.lock().unwrap().get_task(&local).unwrap().notes,
            "已经入队"
        );
        assert!(tick(&a, &mut cache).unwrap());
        assert!(status(&a).unwrap().problem.is_none());
        poll(&b);
        assert_eq!(
            b.lock().unwrap().get_task(&local).unwrap().notes,
            "本机最新修改"
        );
        equal(&a, &b);
    });
}

#[test]
fn same_recurrence_created_once_offline() {
    exercise(|a, b, p| {
        let id = task(&a);
        {
            let mut d = a.lock().unwrap();
            d.add_step(&id, "读书").unwrap();
            d.patch_task(
                &id,
                TaskPatch {
                    remind_at: Some("2032-11-21T09:15".into()),
                    repeat_rule: Some("daily".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        }
        pair(&a, &b, &p);
        for db in [&a, &b] {
            db.lock().unwrap().complete_task(&id).unwrap();
        }
        poll(&a);
        poll(&b);
        poll(&a);
        poll(&b);
        for db in [&a, &b] {
            assert_eq!(count(db, "all"), 1);
            assert_eq!(count(db, "completed"), 1);
            assert!(status(db).unwrap().conflicts.is_empty());
            let d = db.lock().unwrap();
            assert_eq!(
                d.conn
                    .query_row(
                        "SELECT count(*) FROM reminder_jobs WHERE status='pending'",
                        [],
                        |r| r.get::<_, i64>(0)
                    )
                    .unwrap(),
                1
            );
            assert_eq!(
                d.conn
                    .query_row("SELECT count(*) FROM steps", [], |r| r.get::<_, i64>(0))
                    .unwrap(),
                2
            );
        }
        equal(&a, &b);
    })
}
#[test]
fn project_delete_while_peer_adds_task() {
    exercise(|a, b, p| {
        let l = a.lock().unwrap().create_list("板块", None).unwrap().id;
        let id = a
            .lock()
            .unwrap()
            .create_task_in_list("原任务", Some(&l), true)
            .unwrap()
            .id;
        pair(&a, &b, &p);
        a.lock().unwrap().remove_group(&l, true, 1).unwrap();
        let late = b
            .lock()
            .unwrap()
            .create_task_in_list("新任务", Some(&l), true)
            .unwrap()
            .id;
        edit(&b, &id, "新备注");
        poll(&a);
        poll(&b);
        poll(&a);
        poll(&b);
        poll(&a);
        assert_eq!(count(&a, "trash"), 1);
        assert_eq!(count(&a, "all"), 1);
        {
            let d = b.lock().unwrap();
            assert_eq!(d.get_task(&late).unwrap().list_id, d.inbox_id);
        }
        b.lock().unwrap().restore_group(&l).unwrap();
        poll(&b);
        poll(&a);
        equal(&a, &b);
        assert_eq!(a.lock().unwrap().get_task(&id).unwrap().notes, "新备注");
    })
}
#[test]
fn manual_merge_checks_titles_and_preserves_multiline_bodies() {
    for (field, limit) in [("title", 300), ("name", 80)] {
        let full = "🌱".repeat(limit);
        assert_eq!(merged_text(field, format!(" {full} ")).unwrap(), full);
        assert!(merged_text(field, format!("{full}字")).is_err());
        for invalid in ["", "  ", "\rX", "X\nY", "X\tY", "X\u{2028}Y", "X\u{2029}"] {
            assert!(merged_text(field, invalid.into()).is_err());
        }
    }
    for field in ["notes", "description"] {
        let text = " 第一段\n第二段\r\n".repeat(200);
        assert_eq!(merged_text(field, text.clone()).unwrap(), text);
    }
}

#[test]
fn sync_notifies_on_error_and_recovery_without_remote_edits() {
    exercise(|a, b, p| {
        pair(&a, &b, &p);
        let mut cache = Cache::new();
        let moved = p.with_file_name("offline");
        fs::rename(&p, &moved).unwrap();
        assert_eq!(tick_checked(&a, &mut cache).unwrap(), (false, true));
        assert!(status(&a).unwrap().problem.is_some());
        fs::rename(&moved, &p).unwrap();
        assert_eq!(tick_checked(&a, &mut cache).unwrap(), (false, true));
        assert!(status(&a).unwrap().problem.is_none());
        assert_eq!(tick_checked(&a, &mut cache).unwrap(), (false, false));
    });
}

#[test]
fn disconnect_preserves_local_and_remote_rows_and_expires_the_device() {
    exercise(|a, b, p| {
        let id = task(&a);
        pair(&a, &b, &p);
        let mut cache = Cache::new();
        tick(&a, &mut cache).unwrap();
        let old = status(&a).unwrap();
        let remote_files = || {
            fs::read_dir(&p)
                .unwrap()
                .map(|entry| {
                    let file = entry.unwrap();
                    (file.file_name(), fs::read(file.path()).unwrap())
                })
                .collect::<BTreeMap<_, _>>()
        };
        let original = remote_files();
        assert!(disconnect(&a, &mut cache, "other", &old.device).is_err());
        assert!(disconnect(&a, &mut cache, &old.library, "other").is_err());
        assert!(validate_connection(&a.lock().unwrap(), "other", &old.device).is_err());
        fs::rename(&p, p.with_file_name("offline")).unwrap();
        edit(&a, &id, "仅存在于本机");
        tick(&a, &mut cache).unwrap();
        assert!(status(&a).unwrap().pending > 0);
        let before = wire_rows::snapshot(&a.lock().unwrap()).unwrap();
        disconnect(&a, &mut cache, &old.library, &old.device).unwrap();
        assert!(cache.is_empty());
        fs::rename(p.with_file_name("offline"), &p).unwrap();
        poll(&a);
        let unlinked = status(&a).unwrap();
        assert!(unlinked.library.is_empty() && unlinked.device.is_empty());
        assert!(unlinked.pending == 0 && unlinked.problem.is_none());
        assert_eq!(wire_rows::snapshot(&a.lock().unwrap()).unwrap(), before);
        assert_eq!(remote_files(), original);
        poll(&b);
        assert!(b.lock().unwrap().get_task(&id).unwrap().notes.is_empty());
        let next = p.with_file_name("next");
        fs::create_dir(&next).unwrap();
        connect(&a, next, String::new()).unwrap();
        let new = status(&a).unwrap();
        assert_ne!(new.library, old.library);
        assert_ne!(new.device, old.device);
        assert!(validate_connection(&a.lock().unwrap(), &old.workspace_id, &old.device).is_err());
        assert!(disconnect(&a, &mut cache, &old.library, &old.device).is_err());
        assert_eq!(status(&a).unwrap().device, new.device);
    });
}

#[test]
fn failed_disconnect_backup_keeps_the_link() {
    exercise(|a, b, p| {
        pair(&a, &b, &p);
        let old = status(&b).unwrap();
        let root = crate::paths::data_root().unwrap();
        let dir = root.join("backups");
        fs::rename(&dir, root.join("backups-before")).unwrap();
        fs::write(dir, "not a directory").unwrap();
        let err = disconnect(&b, &mut Cache::new(), &old.library, &old.device).unwrap_err();
        assert!(err.to_string().contains("备份失败"));
        assert_eq!(status(&b).unwrap().device, old.device);
    });
}

#[test]
fn paused_folders_recovery_and_relocation() {
    exercise(|a, b, p| {
        let id = task(&a);
        pair(&a, &b, &p);
        let set_paused = |pause| {
            let d = b.lock().unwrap();
            let mut s = Ledger::load(&d).unwrap();
            s.paused = pause;
            s.save(&d).unwrap();
        };
        set_paused(true);
        edit(&a, &id, "同步");
        poll(&a);
        poll(&b);
        assert!(b.lock().unwrap().get_task(&id).unwrap().notes.is_empty());
        set_paused(false);
        poll(&b);
        equal(&a, &b);
        let backup = backup::create_backup(&b.lock().unwrap()).unwrap();
        let preview = backup::restore_to_isolated(&backup.path).unwrap();
        let isolated =
            rusqlite::Connection::open(Path::new(&preview.isolated_dir).join("main.sqlite3"))
                .unwrap();
        assert_eq!(
            isolated
                .query_row("SELECT count(*) FROM sync_local", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        let elsewhere = p.with_file_name("other");
        fs::create_dir(&elsewhere).unwrap();
        assert!(connect(&a, elsewhere, String::new()).is_err());
        let moved = p.with_file_name("移到这里");
        fs::rename(&p, &moved).unwrap();
        poll(&a);
        assert!(status(&a).unwrap().problem.is_some());
        let before = status(&a).unwrap();
        connect(&a, moved, before.library).unwrap();
        poll(&a);
        assert_eq!(before.device, status(&a).unwrap().device);
        assert!(status(&a).unwrap().problem.is_none());
    })
}
#[test]
fn corrupt_new_batch_is_ignored_and_retried_after_repair() {
    exercise(|a, b, p| {
        let id = task(&a);
        pair(&a, &b, &p);
        edit(&a, &id, "修正后");
        poll(&a);
        let name = format!("{}.2.json", status(&a).unwrap().device);
        let path = p.join(&name);
        let bytes = fs::read(&path).unwrap();
        let mut broken: Packet = serde_json::from_slice(&bytes).unwrap();
        broken.batch.version = 99;
        fs::write(&path, broken.batch.bytes().unwrap()).unwrap();
        poll(&b);
        assert!(status(&b).unwrap().problem.is_some());
        assert!(b.lock().unwrap().get_task(&id).unwrap().notes.is_empty());
        assert!(publish(&p, &name, &bytes).is_err());
        fs::write(&path, bytes).unwrap();
        poll(&b);
        equal(&a, &b);
    })
}

use crate::steps::StepPatch;
#[test]
fn step_weight_batch_is_atomic_and_checks_the_original_weights() {
    use serde_json::{from_value, json};
    exercise(|a, b, p| {
        let id = task(&a);
        let mut d = a.lock().unwrap();
        d.add_step(&id, "a").unwrap();
        let steps = d.add_step(&id, "b").unwrap().steps;
        let (x, y) = (&steps[0].id, &steps[1].id);
        d.toggle_step(x).unwrap();
        let batch = |from: [Option<i64>; 2], to: [Option<i64>; 2]| -> StepPatch {
            from_value(json!({"weights":[
                {"id": x, "before": from[0], "weight": to[0]},
                {"id": y, "before": from[1], "weight": to[1]}
            ]})).unwrap()
        };
        let old = [Some(40), Some(60)];
        let new = [Some(50), Some(50)];
        let initial = d.update_step(x, batch([None, None], old)).unwrap();
        assert_eq!(initial.progress, 40);
        // Incomplete or stale edits must never reset a sibling's explicit share.
        let mut partial = batch(old, new);
        partial.weights.as_mut().unwrap().pop();
        let mut mixed = batch(old, new);
        mixed.progress = Some(0);
        for patch in [
            partial,
            mixed,
            batch(old, [Some(50), Some(60)]),
            batch(old, [Some(40), Some(50)]),
            batch(old, [Some(100), None]),
            batch(old, [Some(0), Some(100)]),
            batch(new, [None, None]),
        ] {
            assert!(d.update_step(x, patch).is_err());
        }
        for incomplete in [json!({"id": x, "before": 40}), json!({"id": x, "weight": null})] {
            assert!(from_value::<StepPatch>(json!({"weights": [incomplete]})).is_err());
        }
        // Fail the second write and verify the first write is rolled back too.
        d.conn.execute_batch(
            "CREATE TEMP TRIGGER reject_step BEFORE UPDATE OF weight ON steps
             WHEN OLD.weight=60 BEGIN SELECT RAISE(ABORT, 'test'); END;"
        ).unwrap();
        assert!(d.update_step(x, batch(old, new)).is_err());
        d.conn.execute_batch("DROP TRIGGER reject_step").unwrap();
        let unchanged = d.get_task(&id).unwrap();
        assert_eq!(unchanged.progress, 40);
        assert_eq!([unchanged.steps[0].weight, unchanged.steps[1].weight], old);
        let result = d.update_step(y, batch(old, new)).unwrap();
        assert_eq!(result.progress, 50);
        assert_eq!([result.steps[0].weight, result.steps[1].weight], new);
        assert!(d.update_step(x, batch(old, [None, None])).is_err());
        let auto = d.update_step(x, batch(new, [None, Some(50)])).unwrap();
        assert_eq!(auto.steps[0].weight, None);
        assert_eq!(auto.steps[1].weight, Some(50));
        drop(d);
        pair(&a, &b, &p);
        equal(&a, &b);
    });
}

#[test]
fn step_schedule_validates_same_day_times_and_clears_dependents() {
    exercise(|a, _, _| {
        let id = task(&a);
        let mut d = a.lock().unwrap();
        let x = &d.add_step(&id, "a").unwrap().steps[0].id;
        let patch = |v| serde_json::from_value::<StepPatch>(v).unwrap();
        let schedule = || patch(serde_json::json!({
            "planStart":"2030-01-11", "planEnd":"2030-01-11",
            "planFrom":"09:00", "planUntil":"10:00"
        }));
        d.update_step(x, schedule()).unwrap();
        for invalid in [
            serde_json::json!({"planUntil":"09:00"}),
            serde_json::json!({"planUntil":"08:59"}),
            serde_json::json!({"planFrom":"11:00"}),
            serde_json::json!({"planUntil":"9:10"}),
        ] {
            assert!(d.update_step(x, patch(invalid)).is_err());
        }
        let original = d.get_task(&id).unwrap();
        assert_eq!(original.steps[0].plan_from.as_deref(), Some("09:00"));
        assert_eq!(original.steps[0].plan_until.as_deref(), Some("10:00"));
        d.update_step(x, patch(serde_json::json!({
            "planEnd":"2030-01-12", "planUntil":"06:00"
        }))).unwrap();
        assert!(d.update_step(x, patch(serde_json::json!({"planEnd":"2030-01-11"}))).is_err());
        let day = d.update_step(x, patch(serde_json::json!({"planFrom":""}))).unwrap();
        assert!(day.steps[0].plan_from.is_none() && day.steps[0].plan_until.is_none());
        for clear in [
            serde_json::json!({"planStart":"", "planEnd":"", "planFrom":"", "planUntil":""}),
            serde_json::json!({"planStart":"", "planEnd":""}),
        ] {
            d.update_step(x, schedule()).unwrap();
            let result = d.update_step(x, patch(clear)).unwrap();
            let s = &result.steps[0];
            assert!(s.plan_start.is_none() && s.plan_end.is_none());
            assert!(s.plan_from.is_none() && s.plan_until.is_none());
            let next = d.update_step(x, patch(serde_json::json!({"planStart":"2030-01-20"}))).unwrap();
            assert!(next.steps[0].plan_from.is_none() && next.steps[0].plan_until.is_none());
        }
    });
}

#[test]
fn weighted_steps_roll_up_and_survive_sync() {
    exercise(|a, b, p| {
        let id = task(&a);
        let mut d = a.lock().unwrap();
        d.add_step(&id, "a").unwrap();
        d.add_step(&id, "b").unwrap();
        let steps = d.add_step(&id, "c").unwrap().steps;
        let x = &steps[0].id;
        let y = &steps[1].id;
        assert_eq!(d.toggle_step(x).unwrap().progress, 33);
        let item = d
            .update_step(
                x,
                StepPatch {
                    weight: Some(50),
                    plan_start: Some("2030-02-01".into()),
                    plan_end: Some("2030-02-04".into()),
                    plan_from: Some("09:30".into()),
                    plan_until: Some("10:00".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(item.progress, 50);
        assert!(
            d.update_step(
                y,
                StepPatch {
                    weight: Some(51),
                    ..Default::default()
                }
            )
            .is_err()
        );
        assert!(
            d.update_step(
                x,
                StepPatch {
                    plan_end: Some("2028-01-01".into()),
                    ..Default::default()
                }
            )
            .is_err()
        );
        assert_eq!(
            d.update_step(
                y,
                StepPatch {
                    progress: Some(40),
                    ..Default::default()
                }
            )
            .unwrap()
            .progress,
            60
        );
        d.complete_task(&id).unwrap();
        assert!(d.get_task(&id).unwrap().steps.iter().all(|s| s.done));
        assert_eq!(d.reopen_task(&id).unwrap().progress, 60);
        drop(d);
        pair(&a, &b, &p);
        equal(&a, &b);
        b.lock()
            .unwrap()
            .update_step(
                y,
                StepPatch {
                    progress: Some(80),
                    ..Default::default()
                },
            )
            .unwrap();
        a.lock()
            .unwrap()
            .update_step(
                &steps[2].id,
                StepPatch {
                    progress: Some(20),
                    ..Default::default()
                },
            )
            .unwrap();
        for _ in 0..3 {
            poll(&a);
            poll(&b);
        }
        equal(&a, &b);
        assert_eq!(b.lock().unwrap().get_task(&id).unwrap().progress, 75);
        assert!(status(&a).unwrap().conflicts.is_empty());
        assert!(status(&b).unwrap().conflicts.is_empty());
    })
}

#[test]
fn repeating_step_schedule_shifts_once_on_completion() {
    exercise(|a, _, _| {
        let id = task(&a);
        let mut d = a.lock().unwrap();
        let x = d.add_step(&id, "读书").unwrap().steps[0].id.clone();
        d.patch_task(
            &id,
            TaskPatch {
                due_date: Some("2030-02-28".into()),
                repeat_rule: Some("daily".into()),
                ..Default::default()
            },
        )
        .unwrap();
        d.update_step(
            &x,
            StepPatch {
                plan_start: Some("2030-02-28".into()),
                progress: Some(99),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!d.get_task(&id).unwrap().completed);
        assert!(d.toggle_step(&x).unwrap().completed);
        let next = d.query_tasks("all", None, None).unwrap();
        assert_eq!(next.len(), 1);
        assert_eq!(next[0].steps[0].plan_start.as_deref(), Some("2030-03-01"));
        assert_eq!(next[0].steps[0].progress, 0);
        assert_eq!(d.toggle_step(&x).unwrap().progress, 99);
        d.toggle_step(&x).unwrap();
        assert_eq!(d.query_tasks("all", None, None).unwrap().len(), 1);
    })
}
#[test]
fn upgrading_v4_steps_keeps_old_state_and_ids() {
    exercise(|_, b, _| {
        let id = task(&b);
        let mut d = b.lock().unwrap();
        let s = d.add_step(&id, "一").unwrap().steps[0].id.clone();
        d.conn.execute_batch("DROP TABLE steps;CREATE TABLE steps(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),title TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0,sort_order INTEGER NOT NULL);
     UPDATE meta SET value='4' WHERE key='schema_version';UPDATE tasks SET progress=17;").unwrap();
        d.conn
            .execute("INSERT INTO steps VALUES(?1,?2,'一',0,1)", params![s, id])
            .unwrap();
        *d = Database::open().unwrap();
        let row = d.get_task(&id).unwrap();
        assert_eq!(row.progress, 17);
        assert_eq!(row.steps[0].id, s);
        assert_eq!(row.steps[0].progress, 17);
    })
}

#[test]
fn long_multiline_notes_survive_creation_restart_and_bidirectional_sync() {
    exercise(|a, b, p| {
        let existing = task(&b);
        pair(&a, &b, &p);
        let notes =
            "记录项目背景和用户反馈以及实施方案。👩‍💻\n逐条检查依赖事项与最终验收结果。✅\n\n"
                .repeat(900);
        assert!(notes.chars().filter(|c| ('一'..='鿿').contains(c)).count() > 20_000);
        let id = {
            let mut d = b.lock().unwrap();
            // Same transaction as create_task, with the initial note in the patch.
            let created = d
                .atomic(|db| {
                    let t = db.create_task_in_list("多段长备注", None, true)?;
                    db.patch_task(
                        &t.id,
                        TaskPatch {
                            notes: Some(notes.clone()),
                            ..Default::default()
                        },
                    )
                })
                .unwrap();
            assert!(created.notes == notes);
            *d = Database::open().unwrap();
            assert!(d.get_task(&created.id).unwrap().notes == notes);
            created.id
        };
        poll(&b);
        poll(&a);
        assert!(a.lock().unwrap().get_task(&id).unwrap().notes == notes);
        let revised = format!("{notes}📝 补充意见\r\n末尾文字保留。\n");
        edit(&a, &id, &revised);
        poll(&a);
        poll(&b);
        let mut d = b.lock().unwrap();
        *d = Database::open().unwrap();
        assert!(d.get_task(&id).unwrap().notes == revised);
        assert!(d.get_task(&existing).unwrap().notes.is_empty());
    });
}

fn project_ids(d: &Database) -> Vec<String> {
    d.list_lists(false)
        .unwrap()
        .into_iter()
        .filter(|l| !l.is_inbox)
        .map(|l| l.id)
        .collect()
}

#[test]
fn project_description_syncs_independently_of_renames_and_explicitly_clears() {
    exercise(|a, b, p| {
        let id = a.lock().unwrap().create_list_with_details(
            "示例", None, Some("  "), true,
        ).unwrap().id;
        let key = format!("a/{id}");
        a.lock().unwrap().edit_list(&id, "示例", "#123456", true, Some("")).unwrap();
        let legacy = wire_rows::snapshot(&a.lock().unwrap()).unwrap()[&key].clone();
        assert_eq!(legacy.len(), 7);
        assert!(!legacy.contains_key("description"));
        pair(&a, &b, &p);
        a.lock().unwrap().edit_list(&id, "示例", "#123456", true, Some("排期\n交付")).unwrap();
        b.lock().unwrap().rename_list(&id, "改名").unwrap();
        poll(&a);
        poll(&b);
        poll(&a);
        equal(&a, &b);
        assert!(status(&b).unwrap().conflicts.is_empty());
        let items = b.lock().unwrap().list_lists(true).unwrap();
        let item = &items[1];
        assert_eq!(item.name, "改名");
        assert_eq!(item.description, "排期\n交付");
        b.lock().unwrap().edit_list(&id, "改名", "#123456", true, Some("")).unwrap();
        poll(&b);
        poll(&a);
        equal(&a, &b);
        assert_eq!(wire_rows::snapshot(&a.lock().unwrap()).unwrap()[&key]["description"], "");
    });
}

#[test]
fn project_description_import_preserves_legacy_omission_and_rejects_invalid_fields() {
    exercise(|a, b, p| {
        let id = a.lock().unwrap().create_list_with_details(
            "计划", None, Some("交付清单"), true,
        ).unwrap().id;
        pair(&a, &b, &p);
        let db = b.lock().unwrap();
        let key = format!("a/{id}");
        let mut row = wire_rows::snapshot(&db).unwrap()[&key].clone();
        assert_eq!(row.remove("description").unwrap(), "交付清单");
        row.insert("name".into(), "旧设备改名".into());
        wire_rows::apply(&db, &key, &row).unwrap();
        for value in [Value::Null, Value::from(false), Value::from("字".repeat(2001))] {
            row.insert("description".into(), value);
            assert!(wire_rows::apply(&db, &key, &row).is_err());
        }
        let item = &db.list_lists(false).unwrap()[1];
        assert_eq!(item.name, "旧设备改名");
        assert_eq!(item.description, "交付清单");
    });
}

#[test]
fn task_order_preserves_completion_and_rejects_stale_or_partial_drags() {
    exercise(|_, b, _| {
        let foreign = task(&b);
        let mut d = b.lock().unwrap();
        let list = d.create_list("排期", None).unwrap().id;
        let one = d.create_task_in_list("一", Some(&list), false).unwrap().id;
        let gone = d.create_task_in_list("二", Some(&list), false).unwrap().id;
        let three = d.create_task_in_list("三", Some(&list), true).unwrap().id;
        d.delete_task(&gone).unwrap();
        d.complete_task(&three).unwrap();
        let timestamp = d.query_tasks("completed", None, None).unwrap()[0].completed_at.clone();
        assert!(timestamp.is_some());
        let old = [one.clone(), three.clone()];
        let new = [three.clone(), one.clone()];
        for invalid in [one.clone(), gone, foreign] {
            assert!(d.reorder_tasks(&list, &[one.clone(), invalid], &old).is_err());
        }
        assert!(d.reorder_tasks(&list, &old[..1], &old).is_err());
        d.reorder_tasks(&list, &new, &old).unwrap();
        assert!(d.reorder_tasks(&list, &new, &old).is_err());
        *d = Database::open().unwrap();
        let done = d.query_tasks("completed", None, None).unwrap();
        assert_eq!(done[0].completed_at, timestamp);
        assert_eq!(done[0].sort_order, 1);
        assert_eq!(d.query_tasks("list", Some(&list), None).unwrap()[0].sort_order, 3);
        d.reorder_tasks(&list, &old, &new).unwrap();
        d.archive_list(&list, true).unwrap();
        assert!(d.reorder_tasks(&list, &new, &old).is_err());
    });
}

#[test]
fn task_order_syncs_concurrent_drags_without_mixing_positions() {
    exercise(|a, b, p| {
        let list = a.lock().unwrap().create_list("项目", None).unwrap().id;
        let ids: Vec<_> = ["一", "二", "三"].iter().map(|name|
            a.lock().unwrap().create_task_in_list(name, Some(&list), false).unwrap().id
        ).collect();
        pair(&a, &b, &p);
        let mut left = ids.clone();
        let mut right = ids.clone();
        left.swap(0, 1);
        right.swap(1, 2);
        a.lock().unwrap().reorder_tasks(&list, &left, &ids).unwrap();
        b.lock().unwrap().reorder_tasks(&list, &right, &ids).unwrap();
        poll(&a);
        poll(&b);
        poll(&a);
        equal(&a, &b);
        let tasks = b.lock().unwrap().query_tasks("list", Some(&list), None).unwrap();
        assert_eq!(tasks.iter().map(|t| t.sort_order).collect::<Vec<_>>(), [1, 2, 3]);
        let merged = tasks.into_iter().map(|t| t.id).collect::<Vec<_>>();
        assert!(merged == left || merged == right);
    });
}

#[test]
fn project_order_survives_restart_and_keeps_hidden_slots() {
    exercise(|_, b, _| {
        let inbox_task = task(&b);
        let mut d = b.lock().unwrap();
        let first = d.create_list("旧清单", None).unwrap().id;
        let archived = d.create_list("归档", None).unwrap().id;
        let other = d.create_list("项目", None).unwrap().id;
        d.set_list_project(&other, true).unwrap();
        let removed = d.create_list("已删除", None).unwrap().id;
        let item = d.create_task_in_list("原任务", Some(&first), true).unwrap();
        d.archive_list(&archived, true).unwrap();
        d.remove_group(&removed, false, 0).unwrap();
        let old = project_ids(&d);
        let new = [other.clone(), first.clone()];
        d.reorder_projects(&new, &old).unwrap();
        *d = Database::open().unwrap();
        assert_eq!(project_ids(&d), new);
        assert_eq!(d.get_task(&item.id).unwrap().list_id, first);
        assert_eq!(d.get_task(&inbox_task).unwrap().list_id, d.inbox_id);
        let appended = d.create_list("新增", None).unwrap();
        assert_eq!(appended.sort_order, 5);
        d.restore_group(&removed).unwrap();
        d.archive_list(&archived, false).unwrap();
        assert_eq!(
            project_ids(&d),
            [other, archived, first, removed, appended.id]
        );
        let inbox = &d.list_lists(true).unwrap()[0];
        assert!(inbox.is_inbox && inbox.sort_order == 0);
    });
}

#[test]
fn project_order_rejects_invalid_or_stale_drags_and_rolls_back_writes() {
    exercise(|a, _, _| {
        let mut d = a.lock().unwrap();
        let one = d.create_list("原一", None).unwrap().id;
        let two = d.create_list("原二", None).unwrap().id;
        let archived = d.create_list("隐藏", None).unwrap().id;
        let obsolete = project_ids(&d);
        d.archive_list(&archived, true).unwrap();
        let removed = d.create_list("删除", None).unwrap().id;
        d.remove_group(&removed, true, 0).unwrap();
        let old = project_ids(&d);
        let new = [two.clone(), one.clone()];
        let before = wire_rows::snapshot(&d).unwrap();
        for invalid in [one.clone(), archived, removed, d.inbox_id.clone(), uid()] {
            assert!(d.reorder_projects(&[one.clone(), invalid], &old).is_err());
        }
        assert!(d.reorder_projects(&old[..1], &old).is_err());
        assert!(d.reorder_projects(&new, &obsolete).is_err());
        assert!(d.reorder_projects(&old, &new).is_err());
        d.reorder_projects(&old, &old).unwrap();
        // The first position has already changed when the second update fails.
        d.conn
            .execute_batch(
                "CREATE TEMP TRIGGER fail_reorder BEFORE UPDATE OF sort_order ON lists
             WHEN NEW.sort_order=2 BEGIN SELECT RAISE(ABORT,'fail second update'); END;",
            )
            .unwrap();
        assert!(d.reorder_projects(&new, &old).is_err());
        assert_eq!(wire_rows::snapshot(&d).unwrap(), before);
    });
}

#[test]
fn project_order_syncs_concurrent_drags_as_whole_permutations() {
    exercise(|a, b, p| {
        for name in ["一", "二", "三"] {
            a.lock().unwrap().create_list(name, None).unwrap();
        }
        let original = project_ids(&a.lock().unwrap());
        pair(&a, &b, &p);
        let mut left = original.clone();
        let mut right = original.clone();
        left.swap(0, 1);
        right.swap(1, 2);
        a.lock()
            .unwrap()
            .reorder_projects(&left, &original)
            .unwrap();
        b.lock()
            .unwrap()
            .reorder_projects(&right, &original)
            .unwrap();
        a.lock()
            .unwrap()
            .rename_list(&original[2], "更新名称")
            .unwrap();
        poll(&a);
        poll(&b);
        poll(&a);
        equal(&a, &b);
        let merged = project_ids(&b.lock().unwrap());
        assert!(merged == left || merged == right);
        assert!(status(&a).unwrap().conflicts.is_empty());
        b.lock()
            .unwrap()
            .reorder_projects(&original, &merged)
            .unwrap();
        poll(&b);
        poll(&a);
        assert_eq!(project_ids(&a.lock().unwrap()), original);
        assert_eq!(
            a.lock().unwrap().list_lists(false).unwrap()[3].name,
            "更新名称"
        );
        equal(&a, &b);
    });
}

#[test]
fn project_order_disambiguates_same_name_projects_created_offline() {
    exercise(|a, b, p| {
        pair(&a, &b, &p);
        for peer in [&a, &b] {
            peer.lock().unwrap().create_list("同名", None).unwrap();
        }
        poll(&a);
        poll(&b);
        poll(&a);
        let old = project_ids(&a.lock().unwrap());
        assert_eq!(old.len(), 2);
        assert_eq!(old, project_ids(&b.lock().unwrap()));
        let mut new = old.clone();
        new.reverse();
        a.lock().unwrap().reorder_projects(&new, &old).unwrap();
        poll(&a);
        poll(&b);
        assert_eq!(project_ids(&b.lock().unwrap()), new);
        equal(&a, &b);
    });
}

#[test]
fn custom_weekend_repeat_survives_sync_and_completion() {
    exercise(|a, b, path| {
        let id = task(&a);
        a.lock().unwrap().patch_task(&id, TaskPatch {
            due_date: Some("2030-10-06".into()), // Sunday
            repeat_rule: Some("workdays-67".into()),
            ..Default::default()
        }).unwrap();
        pair(&a, &b, &path);
        {
            let mut db = b.lock().unwrap();
            assert_eq!(db.get_task(&id).unwrap().repeat_rule, "workdays-67");
            db.complete_task(&id).unwrap();
        }
        poll(&b);
        poll(&a);
        equal(&a, &b);
        let db = a.lock().unwrap();
        let tasks = db.query_tasks("all", None, None).unwrap();
        assert_eq!(tasks.len(), 1);
        let next = db.get_task(&tasks[0].id).unwrap();
        assert_eq!(next.repeat_rule, "workdays-67");
        assert_eq!(next.due_date.as_deref(), Some("2030-10-12"));
    });
}
