use std::sync::Mutex;

use chrono::Local;

static TODAY_OVERRIDE: Mutex<Option<String>> = Mutex::new(None);

pub fn today_key() -> String {
    if let Ok(guard) = TODAY_OVERRIDE.lock() {
        if let Some(value) = guard.as_ref() {
            return value.clone();
        }
    }
    Local::now().format("%Y-%m-%d").to_string()
}

#[cfg(test)]
pub fn set_today_override(value: Option<&str>) {
    if let Ok(mut guard) = TODAY_OVERRIDE.lock() {
        *guard = value.map(ToOwned::to_owned);
    }
}
