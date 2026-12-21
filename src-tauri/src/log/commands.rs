//! What the front end can ask of the log: write records, read them back, change the verbosity, export, reveal.
//! The same commands serve the desktop window and the phone, each on its own log.

use super::read;
#[cfg(desktop)]
use serde_json::json;
use serde_json::Value;

/// A batch of records from the web view. `src` is fixed by the platform, never taken from the caller.
#[tauri::command]
pub fn log_write(records: Vec<Value>) {
    let src = if cfg!(mobile) { "phone" } else { "ui" };
    for r in records.iter().take(200) {
        super::ingest(r, src);
    }
}

#[tauri::command]
pub fn log_info() -> Result<read::Info, String> {
    super::dir().map(read::info).ok_or_else(|| "logging is not started".to_string())
}

#[tauri::command]
pub fn log_query(query: read::Query) -> Result<read::Page, String> {
    super::dir().map(|d| read::query(d, &query)).ok_or_else(|| "logging is not started".to_string())
}

#[tauri::command]
pub fn log_set_verbose(verbose: bool) {
    super::set_verbose(verbose);
}

/// Zips the log folder into Downloads and reveals it in the file manager. Desktop only.
#[cfg(desktop)]
#[tauri::command]
pub fn log_export(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let dir = super::dir().ok_or("logging is not started")?;
    let stamp = super::files::now_iso().replace([':', '.'], "-");
    let downloads = app
        .path()
        .download_dir()
        .or_else(|_| {
            std::env::var("HOME")
                .or_else(|_| std::env::var("USERPROFILE"))
                .map(|h| std::path::PathBuf::from(h).join("Downloads"))
        })
        .map_err(|_| "no Downloads folder".to_string())?;
    let _ = std::fs::create_dir_all(&downloads);
    let out = downloads.join(format!("kestrel-logs-{}.zip", &stamp[..19]));

    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("/usr/bin/ditto")
            .args(["-c", "-k", "--keepParent"])
            .arg(dir)
            .arg(&out)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            super::error("log", "export failed", json!({ "status": status.code() }));
            return Err("could not create the log archive".into());
        }
        let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(&out).status();
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let parent = dir.parent().unwrap_or(dir);
        let name = dir.file_name().unwrap_or_else(|| std::ffi::OsStr::new("."));
        let tar_ok = std::process::Command::new("tar.exe")
            .arg("-a")
            .arg("-c")
            .arg("-f")
            .arg(&out)
            .arg("-C")
            .arg(parent)
            .arg(name)
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !tar_ok {
            let script = format!(
                "Compress-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
                dir.to_string_lossy().replace('\'', "''"),
                out.to_string_lossy().replace('\'', "''"),
            );
            let status = std::process::Command::new("powershell.exe")
                .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| e.to_string())?;
            if !status.success() {
                super::error("log", "export failed", json!({ "status": status.code() }));
                return Err("could not create the log archive".into());
            }
        }
        let _ = std::process::Command::new("explorer.exe")
            .arg(format!("/select,{}", out.to_string_lossy()))
            .spawn();
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = dir.parent().unwrap_or(dir);
        let name = dir.file_name().unwrap_or_else(|| std::ffi::OsStr::new("."));
        let status = std::process::Command::new("zip")
            .arg("-r")
            .arg(&out)
            .arg(name)
            .current_dir(parent)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("could not create the log archive".into());
        }
        let _ = std::process::Command::new("xdg-open").arg(&downloads).spawn();
    }

    let out_str = out.to_string_lossy().into_owned();
    super::info("log", "logs exported", json!({ "size": std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0) }));
    Ok(out_str)
}

#[cfg(desktop)]
#[tauri::command]
pub fn log_reveal() {
    if let Some(dir) = super::dir() {
        #[cfg(target_os = "macos")]
        let _ = std::process::Command::new("/usr/bin/open").arg(dir).status();
        #[cfg(target_os = "windows")]
        let _ = std::process::Command::new("explorer.exe").arg(dir).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let _ = std::process::Command::new("xdg-open").arg(dir).spawn();
    }
}
