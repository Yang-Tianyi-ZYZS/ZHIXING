use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::Path;

fn response(arg: &str) -> Option<String> {
    let version = concat!("Zhixing ", env!("CARGO_PKG_VERSION"));
    match arg {
        "-V" | "--version" => Some(format!("{version}\n")),
        "-h" | "--help" => Some(format!(
            "{version}\n\nUsage: zhixing [OPTION]\n\n  -h, --help       Show this help\n  -V, --version    Show the version\n\nRun without options to open the desktop app.\nZHIXING_DATA_DIR selects an isolated data directory.\n"
        )),
        _ => None,
    }
}

pub fn handled() -> bool {
    let Some(text) = std::env::args_os()
        .nth(1)
        .and_then(|a| a.to_str().and_then(response))
    else {
        return false;
    };
    #[cfg(windows)]
    {
        use windows::Win32::System::Console::{
            ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_OUTPUT_HANDLE,
        };
        // GUI executables have no console by default. Keep a redirected
        // stdout intact when the caller already supplied a pipe or file.
        unsafe {
            if !GetStdHandle(STD_OUTPUT_HANDLE).is_ok_and(|h| !h.is_invalid()) {
                let _ = AttachConsole(ATTACH_PARENT_PROCESS);
            }
        }
    }
    let _ = std::io::stdout().write_all(text.as_bytes());
    true
}

pub fn scoped_identifier(base: &str, canonical_path: &Path) -> String {
    let key = Sha256::digest(canonical_path.as_os_str().as_encoded_bytes());
    let suffix: String = key.iter().map(|b| format!("{b:02x}")).collect();
    format!("{base}.data{suffix}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn information_flags_are_independent_of_the_gui() {
        assert_eq!(response("-h"), response("--help"));
        assert!(response("-h").unwrap().contains("Usage: zhixing"));
        assert_eq!(response("-V"), response("--version"));
        assert_eq!(response("-V").unwrap().trim(), concat!("Zhixing ", env!("CARGO_PKG_VERSION")));
        assert!(response("--background").is_none());
    }

    #[test]
    fn identifiers_are_directory_scoped_and_valid_bus_names() {
        let id = |path: &str| scoped_identifier("app.zhixing.desktop", Path::new(path));
        assert_eq!(id("/一 份"), id("/一 份"));
        assert_ne!(id("/一 份"), id("/另 一 份"));
        assert!(id("/一 份").split('.').all(|s| s.starts_with(|c: char| c.is_ascii_alphabetic())
            && s.chars().all(|c| c.is_ascii_alphanumeric())));
    }
}
