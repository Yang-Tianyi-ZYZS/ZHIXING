/// Enumerate family names only. No font files or paths leave the device.
#[tauri::command]
pub fn installed_fonts() -> Vec<String> {
    #[cfg(windows)]
    {
        use std::collections::BTreeSet;
        use windows::Win32::Foundation::LPARAM;
        use windows::Win32::Graphics::Gdi::{
            DEFAULT_CHARSET, EnumFontFamiliesExW, GetDC, LOGFONTW, ReleaseDC, TEXTMETRICW,
        };
        unsafe extern "system" fn visit(
            font: *const LOGFONTW,
            _: *const TEXTMETRICW,
            _: u32,
            ctx: LPARAM,
        ) -> i32 {
            // GDI invokes this callback synchronously while the set is on our stack.
            let names = unsafe { &mut *(ctx.0 as *mut BTreeSet<String>) };
            let face = unsafe { &(*font).lfFaceName };
            let length = face.iter().position(|&v| v == 0).unwrap_or(face.len());
            if let Ok(s) = String::from_utf16(&face[..length]) {
                if !s.is_empty() && !s.starts_with('@') {
                    names.insert(s);
                }
            }
            1
        }
        let mut names = BTreeSet::<String>::new();
        let filter = LOGFONTW {
            lfCharSet: DEFAULT_CHARSET,
            ..Default::default()
        };
        unsafe {
            let hdc = GetDC(None);
            if !hdc.is_invalid() {
                EnumFontFamiliesExW(hdc, &filter, Some(visit), LPARAM(&mut names as *mut _ as isize), 0);
                ReleaseDC(None, hdc);
            }
        }
        names.into_iter().collect()
    }
    #[cfg(target_os = "linux")]
    {
        let Ok(output) = std::process::Command::new("fc-list").arg("--format=%{family[0]}\\n").output() else {
            return vec![];
        };
        String::from_utf8_lossy(&output.stdout).lines()
            .filter(|s| !s.is_empty() && s.len() < 256)
            .map(str::to_owned).collect::<std::collections::BTreeSet<_>>().into_iter().collect()
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    Vec::new()
}

#[cfg(all(windows, test))]
#[test]
fn system_font_list_is_unique_and_readable() {
    let names = installed_fonts();
    assert!(!names.is_empty());
    assert!(names.windows(2).all(|p| p[0] < p[1]));
    assert!(names.iter().all(|name| !name.starts_with('@') && !name.contains('\0')));
}
