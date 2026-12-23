//! Native Linux file pickers. Pass arguments directly without invoking a shell.
use crate::error::{AppError, AppResult};
use std::process::Command;

fn select(args: &[&str]) -> AppResult<Option<String>> {
    let error = || AppError::Message("无法打开文件选择器，请安装 Zenity。".into());
    let output = Command::new("zenity").arg("--file-selection").args(args)
        .output().map_err(|_| error())?;
    if output.status.code() == Some(1) { return Ok(None); }
    if !output.status.success() { return Err(error()); }
    let raw = String::from_utf8(output.stdout).map_err(|_| error())?;
    let path = raw.trim_end_matches('\n');
    if !std::path::Path::new(path).is_absolute() || path.contains('\n') { return Err(error()); }
    Ok(Some(path.into()))
}

pub fn directory() -> AppResult<Option<String>> {
    select(&["--directory"])
}

pub fn save(name: &str, format: &str) -> AppResult<Option<String>> {
    select(&["--save", "--confirm-overwrite", &format!("--filename={name}"), &format!("--file-filter=*.{format}")])
}
