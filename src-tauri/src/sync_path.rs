//! Gate both new selections and previously saved sync folders before any
//! reads. A cloud client's locally mirrored directory is supported.
use crate::error::{AppError, AppResult};
use std::path::{Component, Path};

const LOCAL: &str = "请选择本机磁盘上的私人文件夹，不支持网络共享或映射驱动器。";
fn unsupported() -> AppError {
    AppError::Message(LOCAL.into())
}

pub(crate) fn validate(path: &Path) -> AppResult<()> {
    let text = path.to_string_lossy();
    if !path.is_absolute() || path.parent().is_none() || text.starts_with("//")
        || text.starts_with(r"\\") || text.contains('\0')
        || path.components().any(|c| matches!(c, Component::ParentDir))
    {
        return Err(unsupported());
    }
    #[cfg(windows)]
    windows_local(path)?;
    #[cfg(target_os = "linux")]
    linux_local(path)?;
    Ok(())
}

#[cfg(windows)]
fn windows_local(path: &Path) -> AppResult<()> {
    use std::path::{PathBuf, Prefix};
    use windows::{
        Win32::Storage::FileSystem::{FindClose, FindFirstFileW, GetDriveTypeW, WIN32_FIND_DATAW},
        core::HSTRING,
    };
    let mut parts = path.components();
    let Some(Component::Prefix(prefix)) = parts.next() else { return Err(unsupported()) };
    let Prefix::Disk(letter) = prefix.kind() else { return Err(unsupported()) };
    if parts.next() != Some(Component::RootDir) { return Err(unsupported()); }
    let mut current = PathBuf::from(format!("{}:\\", char::from(letter)));
    // Only removable, fixed or RAM disks. Check the drive root before any
    // operation on the selected path, including existence and canonicalization.
    let drive = unsafe { GetDriveTypeW(&HSTRING::from(current.as_os_str())) };
    if !matches!(drive, 2 | 3 | 6) { return Err(unsupported()); }
    for part in parts {
        let Component::Normal(name) = part else { return Err(unsupported()) };
        let text = name.to_string_lossy();
        if text.contains(['*', '?', ':']) || text.ends_with([' ', '.']) {
            return Err(unsupported());
        }
        current.push(name);
        // Inspect each entry without following name-surrogate reparse points
        // (symlinks and junctions). OneDrive placeholders are not surrogates.
        let mut data = WIN32_FIND_DATAW::default();
        unsafe {
            let handle = FindFirstFileW(&HSTRING::from(current.as_os_str()), &mut data)
                .map_err(|_| AppError::Message("请选择已存在的本机专用文件夹。".into()))?;
            let _ = FindClose(handle);
        }
        if data.dwFileAttributes & 0x400 != 0 && data.dwReserved0 & 0x2000_0000 != 0 {
            return Err(unsupported());
        }
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn remote_mount(path: &Path, mounts: &str) -> bool {
    mounts.lines().any(|line| {
        let Some((meta, kind)) = line.split_once(" - ") else { return false };
        let Some(at) = meta.split_whitespace().nth(4) else { return false };
        let fs = kind.split_whitespace().next().unwrap_or("");
        let network = matches!(fs, "nfs" | "nfs4" | "cifs" | "smb3" | "smbfs" | "ceph" |
            "afs" | "9p" | "davfs" | "davfs2" | "autofs" | "glusterfs" | "lustre" |
            "fuse" | "fuseblk.remote") || fs.starts_with("fuse.");
        network && path.starts_with(at.replace(r"\040", " ").replace(r"\011", "\t")
            .replace(r"\012", "\n").replace(r"\134", "\\"))
    })
}

#[cfg(target_os = "linux")]
fn linux_local(path: &Path) -> AppResult<()> {
    let mounts = std::fs::read("/proc/self/mountinfo").map_err(|_| unsupported())?;
    if remote_mount(path, &String::from_utf8_lossy(&mounts)) { return Err(unsupported()); }
    for part in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if std::fs::symlink_metadata(part).is_ok_and(|m| m.is_symlink()) {
            return Err(unsupported());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_nonlocal_and_ambiguous_paths_before_access() {
        for path in [r"\\server\share\private", "//server/share/private",
                     r"\\?\UNC\server\share", r"\\.\PhysicalDrive0", "relative", "/"] {
            assert!(validate(Path::new(path)).is_err(), "{path}");
        }
        let root = std::env::temp_dir();
        assert!(validate(&root.join("nested").join("..").join("other")).is_err());
        validate(&root).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn recognizes_network_mounts_at_component_boundaries() {
        let mounts = r"1 0 0:1 / / rw - ext4 /dev/vda rw
2 1 0:2 / /mnt/team\040share rw - cifs //host/path rw
3 1 0:3 / /media/remote rw - nfs4 host:/share rw";
        assert!(remote_mount(Path::new("/mnt/team share/tasks"), mounts));
        assert!(remote_mount(Path::new("/media/remote"), mounts));
        assert!(!remote_mount(Path::new("/media/remote-backup"), mounts));
    }
}
