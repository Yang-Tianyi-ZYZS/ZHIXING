use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Defaults {
    language: String,
    region: String,
    sunday: Option<bool>,
    twelve: Option<bool>,
    zone: String,
}

pub fn language() -> &'static str {
    platform::language()
}

#[tauri::command]
pub fn regional_defaults() -> Defaults {
    let (region, sunday, twelve) = platform::calendar();
    Defaults {
        language: language().into(),
        region,
        sunday,
        twelve,
        zone: iana_time_zone::get_timezone().unwrap_or_default(),
    }
}

#[cfg(windows)]
mod platform {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetUserDefaultGeoName(out: *mut u16, count: i32) -> i32;
        fn GetUserDefaultUILanguage() -> u16;
        fn GetLocaleInfoEx(name: *const u16, field: u32, out: *mut u16, count: i32) -> i32;
    }

    pub fn language() -> &'static str {
        // PRIMARYLANGID, independent of the home location and format locale.
        match unsafe { GetUserDefaultUILanguage() } & 0x3ff {
            4 => "zh", 17 => "ja", _ => "en",
        }
    }

    fn number(field: u32) -> Option<u16> {
        let mut out = [0u16; 8];
        // A null locale selects the user's regional formats including overrides.
        let len = unsafe { GetLocaleInfoEx(std::ptr::null(), field, out.as_mut_ptr(), out.len() as i32) };
        (len == 2).then_some(out[0]).and_then(|v| v.checked_sub(48))
    }

    pub fn calendar() -> (String, Option<bool>, Option<bool>) {
        let mut out = [0u16; 16];
        let len = unsafe { GetUserDefaultGeoName(out.as_mut_ptr(), out.len() as i32) };
        let region = if len > 1 { String::from_utf16_lossy(&out[..len as usize - 1]) } else { String::new() };
        // LOCALE_IFIRSTDAYOFWEEK (0=Monday, 6=Sunday), LOCALE_ITIME.
        (region, number(0x100c).map(|n| n == 6), number(0x23).map(|n| n == 0))
    }
}

#[cfg(not(windows))]
mod platform {
    fn locale(category: &str) -> String {
        ["LC_ALL", category, "LANG"].iter()
            .filter_map(|k| std::env::var(k).ok()).find(|v| !v.is_empty()).unwrap_or_default()
    }
    pub fn language() -> &'static str {
        match locale("LC_MESSAGES").split(['_', '-', '.']).next() {
            Some("zh") => "zh", Some("ja") => "ja", _ => "en",
        }
    }
    pub fn calendar() -> (String, Option<bool>, Option<bool>) {
        let tag = locale("LC_TIME");
        let region = tag.split(['.', '@']).next().unwrap_or_default()
            .split(['_', '-']).skip(1).find(|p| p.len() == 2)
            .unwrap_or_default().to_ascii_uppercase();
        (region, None, None)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn read_platform_settings_without_changing_them() {
        let info = super::regional_defaults();
        assert!(matches!(info.language.as_str(), "zh" | "ja" | "en"));
        assert!(info.region.is_empty() || info.region.len() <= 3);
        let mut prefs = crate::db::DevicePrefs::default();
        assert_eq!(prefs.ui_language(), info.language);
        prefs.language = "ja".to_string();
        assert_eq!(prefs.ui_language(), "ja");
    }
}
