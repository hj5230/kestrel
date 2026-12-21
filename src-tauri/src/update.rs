// Installs an update the sidecar has already downloaded, verified and unpacked.
// On macOS, a small detached shell waits for this process to exit, swaps the bundles and reopens Kestrel.
// On Windows, runs the staged NSIS installer silently and exits so the installer can replace files and relaunch.
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::process::{Command, Stdio};
#[cfg(any(target_os = "macos", target_os = "windows"))]
use tauri::Manager;

#[cfg(target_os = "macos")]
const SWAP: &str = r#"pid="$1"; app="$2"; new="$3"; old="$app.previous-$$"
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
if mv "$app" "$old"; then
  if mv "$new" "$app"; then rm -rf "$old"; else mv "$old" "$app"; fi
fi
open "$app""#;

/// The .app this process runs from: …/Kestrel.app/Contents/MacOS/kestrel.
#[cfg(target_os = "macos")]
fn running_bundle() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let bundle = exe.ancestors().nth(3).ok_or("not running from an app bundle")?;
    if bundle.extension().and_then(|e| e.to_str()) != Some("app") {
        return Err("not running from an app bundle".into());
    }
    Ok(bundle.to_path_buf())
}

/// Only a bundle the updater staged under the app's own data folder may be swapped in.
#[cfg(target_os = "macos")]
fn staged_bundle(app: &tauri::AppHandle, staged: &str) -> Result<PathBuf, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?.join("updates");
    let path = Path::new(staged).canonicalize().map_err(|_| "the update is no longer there".to_string())?;
    let root = root.canonicalize().map_err(|_| "no update is staged".to_string())?;
    if !path.starts_with(&root) || path.file_name().and_then(|n| n.to_str()) != Some("Kestrel.app") || !path.join("Contents/Info.plist").is_file() {
        return Err("not a staged update".into());
    }
    Ok(path)
}

#[cfg(target_os = "windows")]
fn staged_installer(app: &tauri::AppHandle, staged: &str) -> Result<PathBuf, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?.join("updates");
    let path = Path::new(staged).canonicalize().map_err(|_| "the update is no longer there".to_string())?;
    let root = root.canonicalize().map_err(|_| "no update is staged".to_string())?;
    let is_exe = path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("exe")).unwrap_or(false);
    if !path.starts_with(&root) || !is_exe || !path.is_file() {
        return Err("not a staged update".into());
    }
    Ok(path)
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn install_update(app: tauri::AppHandle, staged: String) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    let new = staged_bundle(&app, &staged).map_err(|e| {
        crate::log::error("update", "the staged update was refused", serde_json::json!({ "error": e }));
        e
    })?;
    let current = running_bundle().map_err(|e| {
        crate::log::error("update", "cannot tell which app is running", serde_json::json!({ "error": e }));
        e
    })?;
    crate::log::info("update", "installing a staged update and restarting", serde_json::json!({ "from": current.to_string_lossy(), "to": new.to_string_lossy() }));
    Command::new("/bin/sh")
        .arg("-c")
        .arg(SWAP)
        .arg("kestrel-update")
        .arg(std::process::id().to_string())
        .arg(&current)
        .arg(&new)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map_err(|e| {
            crate::log::error("update", "the swap helper could not start", serde_json::json!({ "error": e.to_string() }));
            e.to_string()
        })?;
    app.exit(0);
    Ok(())
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn install_update(app: tauri::AppHandle, staged: String) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let installer = staged_installer(&app, &staged).map_err(|e| {
        crate::log::error("update", "the staged update was refused", serde_json::json!({ "error": e }));
        e
    })?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    crate::log::info("update", "running staged Windows installer", serde_json::json!({ "installer": installer.to_string_lossy() }));
    let script = format!(
        "Start-Sleep -Milliseconds 600; Start-Process -FilePath '{}' -ArgumentList '/S' -Wait; Start-Process -FilePath '{}'",
        installer.to_string_lossy().replace('\'', "''"),
        exe.to_string_lossy().replace('\'', "''"),
    );
    Command::new("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| {
            crate::log::error("update", "the update helper could not start", serde_json::json!({ "error": e.to_string() }));
            e.to_string()
        })?;
    app.exit(0);
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[tauri::command]
pub fn install_update(_app: tauri::AppHandle, _staged: String) -> Result<(), String> {
    Err("automatic update install is not supported on this platform".into())
}
