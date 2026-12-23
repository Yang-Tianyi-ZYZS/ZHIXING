use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};

pub(crate) fn new_private_file(path: &Path) -> std::io::Result<fs::File> {
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)
}

pub(crate) fn private_dir(path: &Path, recursive: bool) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(recursive);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

// Remove only group/other access. Never grant owner write permission to a
// read-only database and never chmod a shared path supplied by the user.
#[cfg(target_os = "linux")]
pub(crate) fn restrict_existing(path: &Path, directory: bool) -> AppResult<()> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
    let Some(info) = metadata(path)? else { return Ok(()) };
    if info.is_dir() != directory || (!directory && (!info.is_file() || info.nlink() != 1)) {
        return Err(AppError::Message("资料库路径无效，请检查本机文件权限。".into()));
    }
    if info.mode() & 0o077 != 0 {
        let handle = fs::OpenOptions::new().read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(path)?;
        let current = handle.metadata()?;
        if (current.dev(), current.ino()) != (info.dev(), info.ino()) {
            return Err(AppError::Message("资料库已变化，请重新打开知行。".into()));
        }
        handle.set_permissions(fs::Permissions::from_mode(current.mode() & 0o700))?;
    }
    Ok(())
}

#[cfg(windows)]
pub fn production_data_root() -> AppResult<PathBuf> {
    let local = env::var("LOCALAPPDATA")
        .map_err(|_| AppError::Message("找不到 LOCALAPPDATA，无法确定本机资料库位置。".into()))?;
    Ok(PathBuf::from(local).join("Zhixing"))
}

#[cfg(not(windows))]
pub fn production_data_root() -> AppResult<PathBuf> {
    let absolute = |v: &str| {
        env::var_os(v)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    absolute("XDG_DATA_HOME")
        .or_else(|| absolute("HOME").map(|home| home.join(".local/share")))
        .map(|dir| dir.join("zhixing"))
        .ok_or_else(|| AppError::Message("无法确定本机资料库位置。".into()))
}

pub fn data_root() -> AppResult<PathBuf> {
    if let Ok(custom) = env::var("ZHIXING_DATA_DIR") {
        let path = PathBuf::from(custom.trim());
        if path.as_os_str().is_empty() {
            return Err(AppError::Message("测试资料库路径不能为空。".into()));
        }
        let production = production_data_root()?;
        if same_path(&path, &production) {
            return Err(AppError::Message(
                "测试资料库不能指向正式资料库目录。".into(),
            ));
        }
        private_dir(&path, true)?;
        return Ok(path);
    }

    if env::var("ZHIXING_PROFILE").ok().as_deref() == Some("test") {
        return Err(AppError::Message(
            "测试模式必须设置 ZHIXING_DATA_DIR，避免写入正式资料库。".into(),
        ));
    }

    let path = production_data_root()?;
    private_dir(&path, true)?;
    #[cfg(target_os = "linux")]
    restrict_existing(&path, true)?;
    Ok(path)
}

pub fn device_prefs_path() -> AppResult<PathBuf> {
    Ok(data_root()?.join("device.json"))
}

pub fn current_workspace_path() -> AppResult<PathBuf> {
    Ok(data_root()?.join("current-workspace.json"))
}

// A missing path and an inaccessible path need different startup decisions.
// Never follow a link from a stored workspace identifier or a recovery choice.
pub(crate) fn metadata(path: &Path) -> AppResult<Option<fs::Metadata>> {
    let info = match fs::symlink_metadata(path) {
        Ok(info) => info,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT includes junctions as well as symlinks.
        info.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let linked = info.file_type().is_symlink();
    if linked {
        return Err(AppError::Message(
            "资料库路径指向链接，请检查本机资料库目录。".into(),
        ));
    }
    Ok(Some(info))
}

pub(crate) fn valid_workspace_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|uuid| !uuid.is_nil() && uuid.to_string() == id)
}

pub(crate) fn profiles_dir() -> AppResult<PathBuf> {
    let path = data_root()?.join("profiles");
    metadata(&path)?;
    #[cfg(target_os = "linux")]
    restrict_existing(&path, true)?;
    Ok(path)
}

pub fn database_path(workspace_id: &str) -> AppResult<PathBuf> {
    if !valid_workspace_id(workspace_id) {
        return Err(AppError::Message("当前资料库标识无效。".into()));
    }
    let dir = profiles_dir()?.join(workspace_id);
    metadata(&dir)?;
    #[cfg(target_os = "linux")]
    restrict_existing(&dir, true)?;
    Ok(dir.join("main.sqlite3"))
}

pub fn backups_dir() -> AppResult<PathBuf> {
    let path = data_root()?.join("backups");
    metadata(&path)?;
    private_dir(&path, true)?;
    #[cfg(target_os = "linux")]
    restrict_existing(&path, true)?;
    Ok(path)
}

fn same_path(left: &PathBuf, right: &PathBuf) -> bool {
    let left = fs::canonicalize(left).unwrap_or_else(|_| left.clone());
    let right = fs::canonicalize(right).unwrap_or_else(|_| right.clone());
    left == right
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::TEST_ENV as LOCK;
    use uuid::Uuid;

    #[test]
    fn test_dir_is_isolated_from_production() {
        let _guard = LOCK.lock().unwrap();
        let dir = std::env::temp_dir().join(format!("zhixing-path-{}", Uuid::new_v4()));
        unsafe {
            env::set_var("ZHIXING_DATA_DIR", &dir);
        }
        let root = data_root().unwrap();
        let production = production_data_root().unwrap();
        assert_eq!(root, dir);
        assert_ne!(root, production);
        unsafe {
            env::remove_var("ZHIXING_DATA_DIR");
        }
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn test_profile_requires_explicit_dir() {
        let _guard = LOCK.lock().unwrap();
        unsafe {
            env::remove_var("ZHIXING_DATA_DIR");
            env::set_var("ZHIXING_PROFILE", "test");
        }
        let err = data_root().unwrap_err();
        assert!(err.to_string().contains("ZHIXING_DATA_DIR"));
        unsafe {
            env::remove_var("ZHIXING_PROFILE");
        }
    }
}
