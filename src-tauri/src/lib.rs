#[cfg(test)]
pub(crate) static TEST_ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());
mod backup;
mod badge;
mod calendars;
#[cfg(desktop)]
mod cli;
mod clock;
mod db;
mod error;
mod fonts;
#[cfg(target_os = "linux")]
mod linux_dialog;
mod m1;
mod paths;
mod projects;
mod recovery;
mod reminder;
mod regional;
mod schedule;
mod startup;
mod steps;
mod sync;
mod sync_path;
mod trash;
mod wire_rows;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_notification::NotificationExt;

use crate::backup::BackupInfo;
use crate::db::{
    BootstrapInfo, Database, DevicePrefs, ReminderJob, TaskItem, load_device_prefs,
    update_device_prefs,
};
use crate::error::AppResult;
use crate::m1::{ListItem, StepItem, TaskDetail, TaskPatch, TaskRow, TaskSnapshot};
use crate::reminder::{ReminderHandle, start_scheduler};

struct AppState {
    db: Arc<Mutex<Database>>,
    reminder: ReminderHandle,
    allow_exit: AtomicBool,
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn emit_refresh(app: &AppHandle, reason: &str) {
    let _ = app.emit("app-refresh", reason);
}

#[tauri::command]
fn bootstrap(state: tauri::State<AppState>) -> AppResult<BootstrapInfo> {
    let db = state
        .db
        .lock()
        .map_err(|_| error::AppError::Message("资料库锁定失败".into()))?;
    db.bootstrap()
}

#[tauri::command]
fn list_today_tasks(state: tauri::State<AppState>) -> AppResult<Vec<TaskItem>> {
    let db = state
        .db
        .lock()
        .map_err(|_| error::AppError::Message("资料库锁定失败".into()))?;
    db.list_today_tasks()
}

#[tauri::command]
fn create_today_task(state: tauri::State<AppState>, title: String) -> AppResult<TaskItem> {
    let mut db = state
        .db
        .lock()
        .map_err(|_| error::AppError::Message("资料库锁定失败".into()))?;
    db.create_today_task(&title)
}

#[tauri::command]
fn complete_task(
    app: AppHandle,
    state: tauri::State<AppState>,
    task_id: String,
) -> AppResult<bool> {
    let mut db = lock_db(&state)?;
    let (completed, generated) = db.complete_with_status(&task_id)?;
    if completed {
        let _ = app.emit("local-task-completed", ());
    }
    Ok(generated)
}

// Only successful local writes produce feedback. Loading, undo and cloud replay
// do not pass this boundary. Read the previous state under the same DB lock.
fn edit_with_feedback(
    app: &AppHandle,
    db: &mut Database,
    id: &str,
    step: bool,
    edit: impl FnOnce(&mut Database) -> AppResult<TaskDetail>,
) -> AppResult<TaskDetail> {
    let sql = if step {
        "SELECT completed_at IS NULL FROM tasks WHERE id=(SELECT task_id FROM steps WHERE id=?1)"
    } else {
        "SELECT completed_at IS NULL FROM tasks WHERE id=?1"
    };
    let was_open: bool = db.conn.query_row(sql, [id], |r| r.get(0))?;
    let result = edit(db)?;
    if was_open && result.completed {
        let _ = app.emit("local-task-completed", ());
    }
    Ok(result)
}

#[tauri::command]
fn schedule_test_reminder(
    state: tauri::State<AppState>,
    delay_seconds: Option<i64>,
) -> AppResult<ReminderJob> {
    let mut db = state
        .db
        .lock()
        .map_err(|_| error::AppError::Message("资料库锁定失败".into()))?;
    let job = db.schedule_test_reminder(delay_seconds.unwrap_or(60))?;
    state.reminder.wake();
    Ok(job)
}

#[tauri::command]
fn pending_test_reminder(state: tauri::State<AppState>) -> AppResult<Option<ReminderJob>> {
    let db = state
        .db
        .lock()
        .map_err(|_| error::AppError::Message("资料库锁定失败".into()))?;
    db.pending_test_reminder()
}

#[tauri::command]
fn acknowledge_close_hint(app: AppHandle) -> AppResult<()> {
    update_device_prefs(|prefs| prefs.close_hint_acknowledged = true)?;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    Ok(())
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[tauri::command]
fn request_quit(app: AppHandle, state: tauri::State<AppState>) {
    state.allow_exit.store(true, Ordering::SeqCst);
    app.exit(0);
}

fn lock_db<'a>(
    state: &'a tauri::State<AppState>,
) -> AppResult<std::sync::MutexGuard<'a, Database>> {
    state
        .db
        .lock()
        .map_err(|_| error::AppError::Message("资料库锁定失败".into()))
}

#[tauri::command]
fn list_lists(
    state: tauri::State<AppState>,
    include_archived: Option<bool>,
) -> AppResult<Vec<ListItem>> {
    lock_db(&state)?.list_lists(include_archived.unwrap_or(false))
}

#[tauri::command]
fn create_list(
    state: tauri::State<AppState>,
    name: String,
    color: Option<String>,
    project: Option<bool>,
    description: Option<String>,
) -> AppResult<ListItem> {
    lock_db(&state)?.create_list_with_details(
        &name, color.as_deref(), description.as_deref(), project.unwrap_or(false),
    )
}

#[tauri::command]
fn rename_list(state: tauri::State<AppState>, list_id: String, name: String) -> AppResult<()> {
    lock_db(&state)?.rename_list(&list_id, &name)
}

#[tauri::command]
fn set_list_project(
    state: tauri::State<AppState>,
    list_id: String,
    enabled: bool,
) -> AppResult<()> {
    lock_db(&state)?.set_list_project(&list_id, enabled)
}

#[tauri::command]
fn archive_list(state: tauri::State<AppState>, list_id: String, archived: bool) -> AppResult<()> {
    lock_db(&state)?.archive_list(&list_id, archived)
}

#[tauri::command]
fn query_tasks(
    state: tauri::State<AppState>,
    view: String,
    list_id: Option<String>,
    search: Option<String>,
) -> AppResult<Vec<TaskRow>> {
    lock_db(&state)?.query_tasks(&view, list_id.as_deref(), search.as_deref())
}

#[tauri::command]
fn task_snapshot(state: tauri::State<AppState>) -> AppResult<TaskSnapshot> {
    lock_db(&state)?.task_snapshot()
}

#[tauri::command]
fn task_summary(state: tauri::State<AppState>, task_id: String) -> AppResult<Option<TaskRow>> {
    lock_db(&state)?.task_summary(&task_id)
}

#[tauri::command]
fn project_steps(
    state: tauri::State<AppState>,
    list_id: String,
) -> AppResult<std::collections::HashMap<String, Vec<StepItem>>> {
    lock_db(&state)?.project_steps(&list_id)
}

#[tauri::command]
fn search_task_ids(state: tauri::State<AppState>, search: String) -> AppResult<Vec<String>> {
    lock_db(&state)?.search_task_ids(&search)
}

#[tauri::command]
fn get_task(state: tauri::State<AppState>, task_id: String) -> AppResult<TaskDetail> {
    lock_db(&state)?.get_task(&task_id)
}

#[tauri::command]
fn create_task(
    state: tauri::State<AppState>,
    title: String,
    list_id: Option<String>,
    in_today: Option<bool>,
    patch: Option<TaskPatch>,
    steps: Option<Vec<steps::NewStep>>,
) -> AppResult<TaskDetail> {
    lock_db(&state)?.create_task_with_steps(
        &title,
        list_id.as_deref(),
        in_today.unwrap_or(false),
        patch,
        steps.unwrap_or_default(),
    )
}

#[tauri::command]
fn patch_task(
    app: AppHandle,
    state: tauri::State<AppState>,
    task_id: String,
    patch: TaskPatch,
) -> AppResult<TaskDetail> {
    let mut db = lock_db(&state)?;
    edit_with_feedback(&app, &mut db, &task_id, false, |d| {
        d.patch_task(&task_id, patch)
    })
}

#[tauri::command]
fn add_step(
    state: tauri::State<AppState>,
    task_id: String,
    title: String,
) -> AppResult<TaskDetail> {
    lock_db(&state)?.add_step(&task_id, &title)
}

#[tauri::command]
fn toggle_step(
    app: AppHandle,
    state: tauri::State<AppState>,
    step_id: String,
) -> AppResult<TaskDetail> {
    let mut db = lock_db(&state)?;
    edit_with_feedback(&app, &mut db, &step_id, true, |d| d.toggle_step(&step_id))
}

#[tauri::command]
fn delete_task(state: tauri::State<AppState>, task_id: String) -> AppResult<()> {
    lock_db(&state)?.atomic(|db| db.delete_task(&task_id))
}

#[tauri::command]
fn restore_task(state: tauri::State<AppState>, task_id: String) -> AppResult<()> {
    lock_db(&state)?.atomic(|db| db.restore_task(&task_id))
}

#[tauri::command]
fn reopen_task(state: tauri::State<AppState>, task_id: String) -> AppResult<TaskDetail> {
    lock_db(&state)?.atomic(|db| db.reopen_task(&task_id))
}

#[tauri::command]
fn alerts(state: tauri::State<AppState>) -> AppResult<Vec<ReminderJob>> {
    lock_db(&state)?.alerts()
}

#[tauri::command]
fn snooze_alert(state: tauri::State<AppState>, id: String) -> AppResult<()> {
    lock_db(&state)?.snooze_alert(&id)?;
    state.reminder.wake();
    Ok(())
}

#[tauri::command]
fn dismiss_alert(state: tauri::State<AppState>, id: String) -> AppResult<()> {
    lock_db(&state)?.dismiss_alert(&id)
}

#[tauri::command]
fn focus_chime(app: AppHandle, message: String) -> AppResult<()> {
    app.notification()
        .builder()
        .title(localized(&system_language(), "知行 · 专注", "Zhixing · Focus", "知行 · 集中"))
        .body(message)
        .show()
        .map_err(|e| error::AppError::Message(e.to_string()))
}

#[tauri::command]
fn get_appearance() -> AppResult<DevicePrefs> {
    Ok(load_device_prefs().unwrap_or_default())
}

#[tauri::command]
fn set_appearance(theme: String, mode: String) -> AppResult<DevicePrefs> {
    update_device_prefs(|prefs| {
        prefs.theme = theme;
        prefs.mode = mode;
    })
}

#[tauri::command]
fn set_hide_notification_titles(hide: bool) -> AppResult<DevicePrefs> {
    update_device_prefs(|prefs| prefs.hide_notification_titles = hide)
}

#[tauri::command]
fn license_notices(app: AppHandle) -> AppResult<String> {
    let dir = app
        .path()
        .resource_dir()
        .map_err(|e| error::AppError::Message(e.to_string()))?;
    let notices = std::fs::read_to_string(dir.join("THIRD_PARTY_NOTICES.txt"))?;
    #[cfg(target_os = "linux")]
    let notices = notices + "\n\n" + &std::fs::read_to_string(dir.join("THIRD_PARTY_LINUX.txt"))?;
    Ok(notices)
}

#[tauri::command]
fn create_backup(state: tauri::State<AppState>) -> AppResult<BackupInfo> {
    let db = lock_db(&state)?;
    backup::create_manual_backup(&db)
}

#[tauri::command]
fn list_backups() -> AppResult<Vec<BackupInfo>> {
    backup::list_backups()
}

#[tauri::command]
fn send_test_notification(app: AppHandle) -> AppResult<()> {
    let lang = system_language();
    app.notification()
        .builder()
        .title(localized(&lang, "知行", "Zhixing", "知行"))
        .body(localized(&lang, "这是一条即时测试通知。点击后应回到知行。", "This is a test notification. Click to return to Zhixing.", "テスト通知です。クリックすると知行に戻ります。"))
        .show()
        .map_err(|e| error::AppError::Message(e.to_string()))
}

fn system_language() -> String {
    load_device_prefs().unwrap_or_default().ui_language().to_owned()
}

fn localized<'a>(lang: &str, zh: &'a str, en: &'a str, ja: &'a str) -> &'a str {
    match lang {
        "en" => en,
        "ja" => ja,
        _ => zh,
    }
}

fn tray_title(lang: &str) -> &'static str {
    localized(lang, "知行 · 在后台运行", "Zhixing · Running in the background", "知行 · バックグラウンドで実行中")
}

fn tray_menu(app: &AppHandle, lang: &str) -> tauri::Result<Menu<tauri::Wry>> {
    let titles = match lang {
        "en" => [
            "Open Today",
            "Quick add",
            "Missed reminders",
            "Focus",
            "Quit Zhixing",
        ],
        "ja" => [
            "今日を開く",
            "タスクを追加",
            "見逃したリマインダー",
            "集中",
            "知行を終了",
        ],
        _ => ["打开今天", "快速新建", "查看错过的提醒", "专注", "退出知行"],
    };
    let open_today = MenuItem::with_id(app, "open_today", titles[0], true, None::<&str>)?;
    let quick_new = MenuItem::with_id(app, "quick_new", titles[1], true, None::<&str>)?;
    let missed = MenuItem::with_id(app, "missed", titles[2], true, None::<&str>)?;
    let focus = MenuItem::with_id(app, "focus", titles[3], true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", titles[4], true, None::<&str>)?;
    Menu::with_items(app, &[&open_today, &quick_new, &missed, &focus, &quit])
}

#[tauri::command]
fn set_language(app: AppHandle, language: String) -> AppResult<()> {
    if !matches!(language.as_str(), "system" | "zh" | "en" | "ja") {
        return Err(error::AppError::Message("不支持的语言".into()));
    }
    let prefs = update_device_prefs(|prefs| prefs.language = language)?;
    let language = prefs.ui_language();
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray_menu(&app, language)
            .and_then(|menu| tray.set_menu(Some(menu)))
            .map_err(|e| error::AppError::Message(e.to_string()))?;
        #[cfg(windows)]
        tray.set_tooltip(Some(tray_title(language)))
            .map_err(|e| error::AppError::Message(e.to_string()))?;
    }
    badge::invalidate();
    Ok(())
}
fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let lang = system_language();
    let menu = tray_menu(app, &lang)?;

    let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-16.png"))
        .or_else(|_| {
            app.default_window_icon()
                .cloned()
                .ok_or_else(|| tauri::Error::AssetNotFound("tray icon".into()))
        })?;

    TrayIconBuilder::with_id("main-tray")
        .icon(tray_icon)
        .menu(&menu)
        .tooltip(tray_title(&lang))
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open_today" => {
                show_main_window(app);
                emit_refresh(app, "tray-open");
                let _ = app.emit("navigate-today", ());
            }
            "quick_new" => {
                show_main_window(app);
                emit_refresh(app, "tray-open");
                let _ = app.emit("focus-quick-input", ());
            }
            "missed" => {
                show_main_window(app);
                emit_refresh(app, "tray-open");
                let _ = app.emit("show-missed-reminders", ());
            }
            "focus" => {
                show_main_window(app);
                let _ = app.emit("open-focus", ());
            }
            "quit" => {
                show_main_window(app);
                let _ = app.emit("confirm-quit", ());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                show_main_window(app);
                emit_refresh(app, "tray-open");
            }
        })
        .build(app)?;
    badge::invalidate();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(desktop)]
    if cli::handled() {
        return;
    }
    let mut context = tauri::generate_context!();
    #[cfg(desktop)]
    if std::env::var_os("ZHIXING_DATA_DIR").is_some()
        && let Ok(root) = paths::data_root()
        && let Ok(path) = root.canonicalize()
    {
        // Single-instance locks and WebView preferences must identify the
        // same directory, even for aliases such as dir/. or symlinks.
        let id = &mut context.config_mut().identifier;
        *id = cli::scoped_identifier(id, &path);
    }
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
            emit_refresh(app, "second-instance");
        }));
    }

    builder
        .manage(startup::Startup::default())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            startup::initialize(app.handle());
            let notify_app = app.handle().clone();
            app.notification().on_action(move |_action| {
                show_main_window(&notify_app);
                emit_refresh(&notify_app, "notification-click");
                let _ = notify_app.emit("notification-activated", ());
            })?;
            if let Err(err) = app.notification().request_permission() {
                eprintln!("notification permission request failed: {err}");
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let app = window.app_handle();
                let allow_exit = app
                    .try_state::<AppState>()
                    .map(|state| state.allow_exit.load(Ordering::SeqCst))
                    .unwrap_or(false);
                if allow_exit || app.tray_by_id("main-tray").is_none() {
                    return;
                }
                api.prevent_close();
                let acknowledged = load_device_prefs()
                    .unwrap_or_else(|_| DevicePrefs::default())
                    .close_hint_acknowledged;
                if acknowledged {
                    let _ = window.hide();
                } else {
                    let _ = app.emit("show-close-hint", ());
                }
            }
            #[cfg(windows)]
            WindowEvent::ScaleFactorChanged { .. } => badge::invalidate(),
            WindowEvent::Focused(true) => {
                badge::invalidate();
                emit_refresh(window.app_handle(), "focus");
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            startup::recovery_status,
            startup::recovery_candidates,
            startup::recovery_preview,
            startup::recovery_apply,
            startup::recovery_retry,
            startup::recovery_empty,
            startup::recovery_folder,
            startup::recovery_quit,
            alerts,
            snooze_alert,
            dismiss_alert,
            focus_chime,
            bootstrap,
            list_today_tasks,
            create_today_task,
            complete_task,
            schedule::jump_to_today,
            schedule_test_reminder,
            pending_test_reminder,
            acknowledge_close_hint,
            hide_to_tray,
            request_quit,
            send_test_notification,
            list_lists,
            create_list,
            rename_list,
            set_list_project,
            archive_list,
            calendars::get_calendars,
            calendars::save_calendars,
            calendars::export_calendar_file,
            sync::choose_folder,
            sync::sync_status,
            sync::inspect_folder,
            sync::sync_action,
            wire_rows::focus_records,
            projects::edit_list,
            projects::reorder_projects,
            projects::reorder_tasks,
            projects::remove_list,
            projects::deleted_lists,
            projects::restore_list,
            fonts::installed_fonts,
            trash::trash_preview,
            trash::empty_trash,
            query_tasks,
            task_snapshot,
            task_summary,
            project_steps,
            search_task_ids,
            get_task,
            create_task,
            patch_task,
            add_step,
            toggle_step,
            steps::edit_step,
            regional::regional_defaults,
            set_language,
            delete_task,
            trash::trash_completed,
            restore_task,
            reopen_task,
            get_appearance,
            set_appearance,
            set_hide_notification_titles,
            create_backup,
            license_notices,
            list_backups,
            backup::get_backup_retention,
            backup::set_backup_retention,
            backup::restore_backup_isolated,
            backup::restore_backup
        ])
        .run(context)
        .expect("error while running 知行");
}
