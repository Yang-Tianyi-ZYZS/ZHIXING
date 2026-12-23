//! Custom calendars belong to a local workspace. The task sync protocol never
//! reads this table, and calendar events never create tasks or reminders.
use crate::{
    AppState,
    db::Database,
    error::{AppError, AppResult},
    lock_db,
};
use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::Path,
};
use uuid::Uuid;

const INVALID: &str = "自定义日历数据无效，请检查日期、颜色和标识。";
const BAD_FILE: &str = "请选择与导出格式一致的本机文件。";
#[cfg(not(target_os = "linux"))]
const DIALOG_FAILED: &str = "无法打开另存为窗口。";
const SAVE_FAILED: &str = "保存日历文件失败，请检查文件是否已打开或目录是否可写。";

fn err(message: &str) -> AppError {
    AppError::Message(message.into())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Calendar {
    id: Uuid,
    name: String,
    color: String,
    visible: bool,
    events: Vec<Event>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Event {
    id: Uuid,
    date: String,
    name: String,
    kind: Kind,
    repeat: Repeat,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Holiday,
    Work,
    Anniversary,
    Event,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Repeat {
    None,
    Yearly,
    Lunar,
}

fn check_name(name: &str, limit: usize) -> AppResult<()> {
    if name.trim().is_empty() || name.chars().count() > limit || name.chars().any(char::is_control) {
        return Err(err("日历名称需为 1–60 个字符，日程名称需为 1–120 个字符。"));
    }
    Ok(())
}

fn validate(calendars: &[Calendar]) -> AppResult<()> {
    if calendars.len() > 64 || calendars.iter().map(|c| c.events.len()).sum::<usize>() > 10_000 {
        return Err(err("自定义日历最多 64 个，日程合计最多 10000 条。"));
    }
    let mut calendars_seen = HashSet::new();
    for c in calendars {
        check_name(&c.name, 60)?;
        if c.id.is_nil()
            || !calendars_seen.insert(c.id)
            || c.color.len() != 7
            || !c.color.starts_with('#')
            || !c.color[1..].bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(err(INVALID));
        }
        let mut events_seen = HashSet::new();
        for event in &c.events {
            check_name(&event.name, 120)?;
            // Lunar recurrence also uses a Gregorian anchor date.
            if event.id.is_nil()
                || !events_seen.insert(event.id)
                || event.date.len() != 10
                || event.date.as_str() < "1000-01-01"
                || event.date.as_str() > "9999-12-31"
                || (event.repeat == Repeat::Lunar
                    && !("1901-02-19"..="2101-01-28").contains(&event.date.as_str()))
                || !NaiveDate::parse_from_str(&event.date, "%Y-%m-%d")
                    .is_ok_and(|d| d.to_string() == event.date)
            {
                return Err(err(INVALID));
            }
        }
    }
    Ok(())
}

pub(crate) fn read_calendars(conn: &Connection) -> AppResult<Vec<Calendar>> {
    let data = conn
        .query_row("SELECT data FROM calendars_local WHERE id = 1", [], |row| {
            row.get::<_, String>(0)
        })
        .optional()?;
    let Some(data) = data else {
        return Ok(Vec::new());
    };
    let calendars: Vec<Calendar> = serde_json::from_str(&data).map_err(|_| err(INVALID))?;
    validate(&calendars)?;
    Ok(calendars)
}

impl Database {
    pub(crate) fn replace_calendars(&self, calendars: &[Calendar]) -> AppResult<()> {
        validate(calendars)?;
        // One bound statement atomically replaces all entries, preserving
        // their order. A failed edit cannot leave a partially imported set.
        self.conn.execute(
            "INSERT INTO calendars_local(id, data) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET data = excluded.data
             WHERE calendars_local.data <> excluded.data",
            [serde_json::to_string(calendars)?],
        )?;
        Ok(())
    }
}

#[tauri::command]
pub fn get_calendars(state: tauri::State<AppState>) -> AppResult<Vec<Calendar>> {
    read_calendars(&lock_db(&state)?.conn)
}

#[tauri::command]
pub fn save_calendars(state: tauri::State<AppState>, calendars: Vec<Calendar>) -> AppResult<()> {
    lock_db(&state)?.replace_calendars(&calendars)
}

fn export_extension(name: &str) -> AppResult<&'static str> {
    // The webview can suggest a leaf name, never the path to write.
    if name.trim() != name
        || name.chars().any(char::is_control)
        || name.contains(['/', '\\', ':', '<', '>', '"', '|', '?', '*'])
    {
        return Err(err(BAD_FILE));
    }
    let ext = Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .ok_or_else(|| err(BAD_FILE))?;
    ["xlsx", "csv", "ics"]
        .into_iter()
        .find(|candidate| ext.eq_ignore_ascii_case(candidate))
        .ok_or_else(|| err(BAD_FILE))
}

fn write_export(path: &Path, format: &str, bytes: &[u8]) -> AppResult<()> {
    let name = path.file_name().and_then(|s| s.to_str()).ok_or_else(|| err(BAD_FILE))?;
    if !path.is_absolute() || export_extension(name)? != format {
        return Err(err(BAD_FILE));
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        use windows::{Win32::UI::Shell::PathIsNetworkPathW, core::HSTRING};
        let disk = matches!(path.components().next(), Some(Component::Prefix(p))
            if matches!(p.kind(), Prefix::Disk(_)));
        if !disk || unsafe { PathIsNetworkPathW(&HSTRING::from(path.as_os_str())).as_bool() } {
            return Err(err(BAD_FILE));
        }
    }
    if let Ok(metadata) = fs::symlink_metadata(path)
        && !metadata.is_file()
    {
        return Err(err(BAD_FILE));
    }
    // Never truncate the previous file if writing, flushing or replacing fails.
    let temp = path.with_file_name(format!(".zhixing-{}.tmp", Uuid::new_v4()));
    let mut file = crate::paths::new_private_file(&temp).map_err(|_| err(SAVE_FAILED))?;
    let saved = (|| -> std::io::Result<()> {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if saved.is_err() {
        let _ = fs::remove_file(&temp);
    }
    saved.map_err(|_| err(SAVE_FAILED))
}

#[cfg(windows)]
fn save_as(hwnd: isize, name: &str, format: &str) -> windows::core::Result<Option<String>> {
    use windows::{
        Win32::{
            Foundation::{ERROR_CANCELLED, HWND},
            System::Com::*,
            UI::Shell::{Common::COMDLG_FILTERSPEC, *},
        },
        core::{HSTRING, w},
    };
    // Use the same dedicated STA pattern as the existing folder picker.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let result = (|| {
            let dialog: IFileSaveDialog =
                CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
            let (label, pattern) = match format {
                "xlsx" => (w!("Excel (*.xlsx)"), w!("*.xlsx")),
                "csv" => (w!("CSV (*.csv)"), w!("*.csv")),
                _ => (w!("iCalendar (*.ics)"), w!("*.ics")),
            };
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
                pszName: label,
                pszSpec: pattern,
            }])?;
            dialog.SetDefaultExtension(&HSTRING::from(format))?;
            dialog.SetFileName(&HSTRING::from(name))?;
            dialog.SetOptions(
                dialog.GetOptions()?
                    | FOS_FORCEFILESYSTEM
                    | FOS_STRICTFILETYPES
                    | FOS_PATHMUSTEXIST
                    | FOS_OVERWRITEPROMPT
                    | FOS_DONTADDTORECENT
                    | FOS_NODEREFERENCELINKS
                    | FOS_NOTESTFILECREATE
                    | FOS_NOCHANGEDIR,
            )?;
            if let Err(e) = dialog.Show(Some(HWND(hwnd as _))) {
                if e.code() == ERROR_CANCELLED.to_hresult() {
                    return Ok(None);
                }
                return Err(e);
            }
            let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let text = path.to_string();
            CoTaskMemFree(Some(path.0 as _));
            Ok(Some(text?))
        })();
        CoUninitialize();
        result
    }
}

#[tauri::command]
pub async fn export_calendar_file(
    window: tauri::Window,
    name: String,
    bytes: Vec<u8>,
) -> AppResult<bool> {
    let format = export_extension(&name)?;
    if bytes.is_empty() || bytes.len() > 32 * 1024 * 1024 {
        return Err(err("导出内容不能为空或超过 32 MiB。"));
    }
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|_| err(DIALOG_FAILED))?.0 as isize;
        tauri::async_runtime::spawn_blocking(move || {
            let selected = std::thread::Builder::new()
                .spawn(move || save_as(hwnd, &name, format))
                .map_err(|_| err(DIALOG_FAILED))?
                .join()
                .map_err(|_| err(DIALOG_FAILED))?
                .map_err(|_| err(DIALOG_FAILED))?;
            let Some(path) = selected else {
                return Ok(false);
            };
            write_export(Path::new(&path), format, &bytes)?;
            Ok(true)
        })
        .await
        .map_err(|_| err(SAVE_FAILED))?
    }
    #[cfg(target_os = "linux")]
    {
        let _ = window;
        tauri::async_runtime::spawn_blocking(move || {
            let Some(path) = crate::linux_dialog::save(&name, format)? else { return Ok(false) };
            write_export(Path::new(&path), format, &bytes)?;
            Ok(true)
        }).await.map_err(|_| err(SAVE_FAILED))?
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (window, format);
        Err(err(DIALOG_FAILED))
    }
}

#[cfg(test)]
#[path = "calendar_tests.rs"]
pub(crate) mod tests;
