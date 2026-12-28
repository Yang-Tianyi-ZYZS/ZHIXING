use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

use crate::db::Database;
use crate::error::AppResult;
use crate::{localized, system_language};

#[derive(Clone)]
pub struct ReminderHandle {
    tx: mpsc::Sender<()>,
}

impl ReminderHandle {
    pub fn wake(&self) {
        let _ = self.tx.send(());
    }
}

pub fn start_scheduler(app: AppHandle, db: Arc<Mutex<Database>>) -> ReminderHandle {
    let (tx, rx) = mpsc::channel();
    thread::Builder::new()
        .name("zhixing-reminder".into())
        .spawn(move || {
            let mut last_offset = None;
            let mut badge = crate::badge::Badge::default();
            loop {
                if dispatch_due(&app, &db, &mut last_offset).is_err() {
                    let _ = app.emit("reminder-storage-error", ());
                }
                badge.update(&app, &db);
                match rx.recv_timeout(Duration::from_secs(1)) {
                    Ok(()) | Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
        })
        .expect("failed to start reminder scheduler");
    ReminderHandle { tx }
}

// Only defer operations before dispatch. Once the OS has received a
// notification, saving its result must not cause a second delivery.
fn poll_result<T>(result: AppResult<T>) -> Result<Option<T>, String> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.is_database_busy() => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn notification_body<'a>(prefs: &crate::db::DevicePrefs, kind: &str, title: &'a str) -> &'a str {
    if kind == "test" {
        localized(prefs.ui_language(), "这是一条 1 分钟测试提醒。关闭窗口后，知行仍在托盘中运行。",
            "This is a one-minute test reminder. Zhixing stays in the system tray when the window closes.",
            "1 分後のテスト通知です。ウィンドウを閉じても、知行はトレイで動作します。")
    } else if prefs.hide_notification_titles {
        localized(prefs.ui_language(), "你有一条任务提醒，请打开知行查看。",
            "A task reminder is due. Open Zhixing to view it.",
            "タスクのリマインダーです。知行を開いてご確認ください。")
    } else {
        title
    }
}

fn dispatch_due(app: &AppHandle, db: &Arc<Mutex<Database>>, last_offset: &mut Option<i32>) -> Result<(), String> {
    let offset = chrono::Local::now().offset().local_minus_utc();
    let zone = iana_time_zone::get_timezone().ok();
    let due = {
        let mut guard = db.lock().map_err(|_| "资料库锁定失败".to_string())?;
        let current = zone.unwrap_or_else(|| guard.timezone.clone());
        if *last_offset != Some(offset) || guard.timezone != current {
            let changed = last_offset.is_some() || guard.timezone != current;
            if poll_result(guard.atomic(|db| db.rebase_pending(&current)))?.is_none() {
                return Ok(());
            }
            guard.timezone = current;
            *last_offset = Some(offset);
            if changed { let _ = app.emit("app-refresh", "timezone"); }
        }
        let Some(count) = poll_result(guard.collect_missed())? else {
            return Ok(());
        };
        if count > 0 {
            let lang = system_language();
            let message = match lang.as_str() {
                "en" if count == 1 => "You have one missed reminder.".to_owned(),
                "en" => format!("You have {count} missed reminders."),
                "ja" => format!("未確認のリマインダーが {count} 件あります。"),
                _ => format!("有 {count} 条提醒待查看。"),
            };
            let _ = app
                .notification()
                .builder()
                .title(localized(&lang, "知行 · 错过的提醒", "Zhixing · Missed reminders", "知行 · 未確認のリマインダー"))
                .body(message)
                .show();
            let _ = app.emit("app-refresh", "missed");
        }
        let Some(jobs) = poll_result(guard.due_pending_jobs())? else {
            return Ok(());
        };
        jobs
    };

    for job in due {
        let claimed = {
            let mut guard = db.lock().map_err(|_| "资料库锁定失败".to_string())?;
            let Some(claimed) = poll_result(guard.claim_job(&job.id))? else {
                return Ok(());
            };
            claimed
        };
        if !claimed {
            continue;
        }

        let prefs = crate::db::load_device_prefs().unwrap_or_default();
        let body = notification_body(&prefs, &job.kind, &job.title);

        let show_result = app
            .notification()
            .builder()
            .title(localized(prefs.ui_language(), "知行", "Zhixing", "知行"))
            .body(body)
            .show();

        let mut guard = db.lock().map_err(|_| "资料库锁定失败".to_string())?;
        match show_result {
            Ok(()) => {
                guard
                    .mark_job_result(&job.id, true, None)
                    .map_err(|e| e.to_string())?;
                let _ = app.emit("reminder-fired", &job);
            }
            Err(err) => {
                let message = err.to_string();
                let _ = app.emit("reminder-error", ());
                guard
                    .mark_job_result(&job.id, false, Some(&message))
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::poll_result;
    use rusqlite::{Error, ffi};

    #[test]
    fn notification_text_is_private_unless_explicitly_enabled() {
        let mut prefs = crate::db::DevicePrefs::default();
        for lang in ["zh", "en", "ja"] {
            prefs.language = lang.into();
            assert!(!super::notification_body(&prefs, "task:id", "sensitive").contains("sensitive"));
        }
        prefs.hide_notification_titles = false;
        assert_eq!(super::notification_body(&prefs, "task:id", "sensitive"), "sensitive");
        assert!(!super::notification_body(&prefs, "test", "sensitive").contains("sensitive"));
    }

    #[test]
    fn reminder_poll_defers_only_transient_lock_errors() {
        let poll = |code| {
            let err = Error::SqliteFailure(ffi::Error::new(code), None);
            poll_result::<usize>(Err(err.into()))
        };
        for code in [ffi::SQLITE_BUSY, ffi::SQLITE_BUSY_SNAPSHOT, ffi::SQLITE_LOCKED] {
            assert_eq!(poll(code).unwrap(), None);
        }
        assert!(poll(ffi::SQLITE_CORRUPT).is_err());
        assert!(poll(ffi::SQLITE_READONLY).is_err());
        assert_eq!(poll_result(Ok(false)).unwrap(), Some(false));
    }
}
