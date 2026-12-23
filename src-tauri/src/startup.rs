//! Recovery runs without an AppState. Nothing may schedule work on a broken
//! database, and only one validated connection can be published to the app.
use crate::{
    AppState, backup, build_tray,
    db::Database,
    error::{AppError, AppResult},
    paths, recovery, start_scheduler, sync,
};
use serde::Serialize;
use std::sync::{Arc, Mutex, atomic::AtomicBool};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub(crate) struct Startup {
    error: Mutex<String>,
    operation: Mutex<()>,
}

#[derive(Serialize)]
pub(crate) struct Status {
    ready: bool,
    error: String,
    root: String,
}

fn message(s: &str) -> AppError {
    AppError::Message(s.to_owned())
}

pub(crate) fn available(app: &AppHandle) -> AppResult<tauri::State<'_, AppState>> {
    app.try_state::<AppState>()
        .ok_or_else(|| message("无法打开知行"))
}

fn attach(app: &AppHandle, db: Database) -> String {
    let id = db.workspace_id.clone();
    let db = Arc::new(Mutex::new(db));
    let reminder = start_scheduler(app.clone(), Arc::clone(&db));
    app.manage(sync::Service::default());
    app.manage(AppState {
        db: db.clone(),
        reminder,
        allow_exit: AtomicBool::new(false),
    });
    backup::start(db.clone());
    sync::start(app.clone(), db);
    if let Err(e) = build_tray(app) {
        eprintln!("Unable to create tray icon: {e}");
    }
    id
}

pub(crate) fn initialize(app: &AppHandle) {
    let startup = app.state::<Startup>();
    match Database::open() {
        Ok(db) => {
            attach(app, db);
        }
        Err(e) => {
            // The message is shown locally. Avoid recording filenames or user data.
            eprintln!("[startup] recovery required");
            *startup.error.lock().unwrap_or_else(|e| e.into_inner()) = e.to_string();
        }
    }
}

#[tauri::command]
pub(crate) fn recovery_status(app: AppHandle) -> Status {
    let ready = app.try_state::<AppState>().is_some();
    let startup = app.state::<Startup>();
    Status {
        ready,
        error: if ready {
            String::new()
        } else {
            startup
                .error
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone()
        },
        root: if ready {
            String::new()
        } else {
            paths::data_root()
                .map(|d| d.to_string_lossy().into_owned())
                .unwrap_or_default()
        },
    }
}

async fn rescue<T, F>(app: AppHandle, action: F) -> AppResult<T>
where
    T: Send + 'static,
    F: FnOnce(&AppHandle) -> AppResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let startup = app.state::<Startup>();
        let _exclusive = startup
            .operation
            .try_lock()
            .map_err(|_| message("正在处理其他恢复操作，请稍后重试。"))?;
        if app.try_state::<AppState>().is_some() {
            return Err(message("资料库已打开，请返回主界面。"));
        }
        action(&app)
    })
    .await
    .map_err(|_| message("无法完成恢复，请重试。"))?
}

#[tauri::command]
pub(crate) async fn recovery_candidates(app: AppHandle) -> AppResult<Vec<recovery::Candidate>> {
    rescue(app, |_| recovery::candidates()).await
}

#[tauri::command]
pub(crate) async fn recovery_preview(app: AppHandle, id: String) -> AppResult<recovery::Preview> {
    rescue(app, move |_| recovery::preview(&id)).await
}

async fn start_with(
    app: AppHandle,
    open: impl FnOnce() -> AppResult<Database> + Send + 'static,
) -> AppResult<String> {
    rescue(app, move |app| {
        let _ = app.emit("restore-progress", "checking");
        let result = open();
        match result {
            Ok(db) => {
                let _ = app.emit("restore-progress", "switching");
                let id = attach(app, db);
                let _ = app.emit("restore-progress", "ready");
                Ok(id)
            }
            Err(e) => {
                *app.state::<Startup>()
                    .error
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = e.to_string();
                Err(e)
            }
        }
    })
    .await
}

#[tauri::command]
pub(crate) async fn recovery_apply(app: AppHandle, id: String, token: String) -> AppResult<String> {
    start_with(app, move || recovery::recover(&id, &token)).await
}

#[tauri::command]
pub(crate) async fn recovery_retry(app: AppHandle) -> AppResult<String> {
    start_with(app, recovery::retry).await
}

#[tauri::command]
pub(crate) async fn recovery_empty(app: AppHandle) -> AppResult<String> {
    start_with(app, recovery::create_empty).await
}

#[tauri::command]
pub(crate) fn recovery_folder() -> AppResult<()> {
    let dir = paths::data_root()?.canonicalize()?;
    #[cfg(windows)]
    let mut command = std::process::Command::new("explorer.exe");
    #[cfg(target_os = "linux")]
    let mut command = std::process::Command::new("xdg-open");
    #[cfg(not(any(windows, target_os = "linux")))]
    let mut command = std::process::Command::new("open");
    let mut child = command
        .arg(dir)
        .spawn()
        .map_err(|_| message("无法打开资料库文件夹。"))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn recovery_quit(app: AppHandle) -> AppResult<()> {
    if app.try_state::<AppState>().is_some() {
        return Err(message("资料库已打开，请返回主界面。"));
    }
    app.exit(0);
    Ok(())
}
