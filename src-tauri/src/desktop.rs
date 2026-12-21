mod ipc;

use ipc::Endpoint;
use std::sync::Mutex;
use tauri::{Manager, RunEvent, Runtime};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

#[derive(Default)]
struct Backend {
    info: Mutex<Option<Endpoint>>,
    streams: ipc::Streams,
    child: Mutex<Option<CommandChild>>,
    shutting_down: Mutex<bool>,
    restarts: Mutex<Vec<std::time::Instant>>,
}

/// View > Toggle Developer Tools. The "devtools" feature keeps the inspector in release builds as well.
#[tauri::command]
fn toggle_devtools(window: tauri::WebviewWindow) {
    if window.is_devtools_open() {
        window.close_devtools();
    } else {
        window.open_devtools();
    }
}

fn spawn_backend(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let data_dir = match std::env::var("KESTREL_DATA_DIR") {
        Ok(dir) if !dir.trim().is_empty() => std::path::PathBuf::from(dir),
        _ => app.path().app_data_dir()?,
    };
    std::fs::create_dir_all(&data_dir)?;
    let token = uuid::Uuid::new_v4().simple().to_string();
    #[cfg(unix)]
    let dir = {
        use std::os::unix::fs::PermissionsExt;
        tempfile::Builder::new().prefix("kestrel-").permissions(std::fs::Permissions::from_mode(0o700)).tempdir_in("/tmp")?
    };
    let mut args = vec![
        "--data-dir".into(), data_dir.to_string_lossy().into_owned(),
        "--token".into(), token.clone(), "--native-ipc".into(),
        "--watch-stdin".into(), "--log-stdout".into(),
    ];
    #[cfg(unix)]
    let socket = dir.path().join("agent.sock");
    #[cfg(unix)]
    args.extend(["--socket".into(), socket.to_string_lossy().into_owned()]);
    #[cfg(not(unix))]
    args.extend(["--port".into(), if cfg!(debug_assertions) { "47822" } else { "0" }.into()]);

    let shell = app.shell();
    let command = if cfg!(debug_assertions) {
        args.push("--dev".to_string());
        let entry = concat!(env!("CARGO_MANIFEST_DIR"), "/../sidecar/main.ts");
        // --watch reruns the sidecar when its sources change; it signals readiness again on the private endpoint.
        let mut full = vec!["--watch".to_string(), "--no-clear-screen".to_string(), "run".to_string(), entry.to_string()];
        full.extend(args);
        shell.command("bun").args(full)
    } else {
        shell.sidecar("kestrel-agent")?.args(args)
    };

    let (mut rx, child) = command.spawn().map_err(|e| {
        crate::log::error("shell", "the sidecar could not be started", serde_json::json!({ "error": e.to_string() }));
        e
    })?;
    let pid = child.pid();
    *app.state::<Backend>().child.lock().unwrap() = Some(child);

    let handle = app.clone();
    crate::log::info("shell", "sidecar started", serde_json::json!({ "pid": pid }));
    tauri::async_runtime::spawn(async move {
        #[cfg(unix)]
        let _keep_socket_dir = dir;
        let started = std::time::Instant::now();
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    let text = String::from_utf8_lossy(&bytes).to_string();
                    for line in text.lines() {
                        if let Some(ready) = line.trim().strip_prefix("KESTREL_READY ") {
                            #[cfg(unix)]
                            let endpoint = Endpoint::unix(&socket, &token);
                            #[cfg(not(unix))]
                            let endpoint = Endpoint::tcp(ready, &token);
                            let _ = ready;
                            match endpoint {
                                Ok(endpoint) => {
                                    *handle.state::<Backend>().info.lock().unwrap() = Some(endpoint);
                                    crate::log::info("shell", "agent IPC ready", serde_json::json!({ "ms": started.elapsed().as_millis() as u64 }));
                                }
                                Err(error) => crate::log::error("shell", "invalid agent IPC endpoint", serde_json::json!({ "error": error })),
                            }
                        } else if !crate::log::ingest_sidecar_line(line) {
                            // Anything that is not a record is raw output (a library's print, a runtime message).
                            crate::log::info("sidecar-stdout", line, serde_json::Value::Null);
                        }
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    for line in String::from_utf8_lossy(&bytes).lines().filter(|l| !l.trim().is_empty()) {
                        crate::log::warn("sidecar-stderr", line, serde_json::Value::Null);
                    }
                }
                CommandEvent::Error(e) => crate::log::error("shell", "the sidecar reported an error", serde_json::json!({ "error": e })),
                CommandEvent::Terminated(status) => {
                    let expected = *handle.state::<Backend>().shutting_down.lock().unwrap();
                    let fields = serde_json::json!({ "code": status.code, "signal": status.signal, "uptimeMs": started.elapsed().as_millis() as u64, "expected": expected });
                    if expected {
                        crate::log::info("shell", "sidecar exited", fields);
                    } else {
                        crate::log::error("shell", "sidecar exited unexpectedly", fields);
                    }
                    let state = handle.state::<Backend>();
                    *state.info.lock().unwrap() = None;
                    *state.child.lock().unwrap() = None;
                    if *state.shutting_down.lock().unwrap() {
                        break;
                    }
                    let allowed = {
                        let mut restarts = state.restarts.lock().unwrap();
                        let now = std::time::Instant::now();
                        restarts.retain(|t| now.duration_since(*t).as_secs() < 60);
                        restarts.push(now);
                        restarts.len() <= 5
                    };
                    if allowed {
                        crate::log::warn("shell", "restarting the sidecar", serde_json::Value::Null);
                        let h = handle.clone();
                        tauri::async_runtime::spawn(async move {
                            std::thread::sleep(std::time::Duration::from_millis(800));
                            if let Err(e) = spawn_backend(&h) {
                                crate::log::error("shell", "the sidecar could not be restarted", serde_json::json!({ "error": e.to_string() }));
                            }
                        });
                    } else {
                        crate::log::error("shell", "the sidecar keeps crashing; not restarting it", serde_json::Value::Null);
                    }
                    break;
                }
                _ => {}
            }
        }
    });
    Ok(())
}

pub fn setup(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(false);
    builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_shell::init())
        .manage(Backend::default())
        .invoke_handler(tauri::generate_handler![
            ipc::agent_rpc,
            ipc::agent_upload,
            ipc::agent_events_connect,
            ipc::agent_events_disconnect,
            toggle_devtools,
            crate::update::install_update,
            crate::log::commands::log_write,
            crate::log::commands::log_info,
            crate::log::commands::log_query,
            crate::log::commands::log_set_verbose,
            crate::log::commands::log_export,
            crate::log::commands::log_reveal
        ])
        .setup(|app| {
            crate::log::init(app.path().app_log_dir()?);
            crate::migrate::run(app.handle());
            spawn_backend(app.handle())?;
            Ok(())
        })
}

pub fn on_event<R: Runtime>(app: &tauri::AppHandle<R>, event: &RunEvent) {
    if let RunEvent::Exit = event {
        let state = app.state::<Backend>();
        *state.shutting_down.lock().unwrap() = true;
        crate::log::info("shell", "app exiting", serde_json::Value::Null);
        let child = state.child.lock().unwrap().take();
        if let Some(child) = child {
            let _ = child.kill();
        }
    }
}
