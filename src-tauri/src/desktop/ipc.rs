//! Native bridge to the agent. The webview never sees the socket path or its authentication token.
use super::Backend;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tauri::{ipc::{Channel, InvokeBody, Request}, State};
use tokio::sync::oneshot;

#[derive(Clone)]
pub(super) struct Endpoint {
    client: reqwest::Client,
    origin: String,
    token: String,
}

impl Endpoint {
    fn new(builder: reqwest::ClientBuilder, origin: String, token: &str) -> Result<Self, String> {
        let client = builder.no_proxy().redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never()).connect_timeout(Duration::from_secs(3))
            .build().map_err(|e| e.to_string())?;
        Ok(Self { client, origin, token: token.into() })
    }

    #[cfg(unix)]
    pub(super) fn unix(path: &std::path::Path, token: &str) -> Result<Self, String> {
        Self::new(reqwest::Client::builder().unix_socket(path.to_path_buf()), "http://localhost".into(), token)
    }

    #[cfg(not(unix))]
    pub(super) fn tcp(ready: &str, token: &str) -> Result<Self, String> {
        let ready: Value = serde_json::from_str(ready).map_err(|e| e.to_string())?;
        let port = ready["port"].as_u64().and_then(|n| u16::try_from(n).ok()).filter(|n| *n != 0)
            .ok_or("Invalid agent port")?;
        Self::new(reqwest::Client::builder(), format!("http://127.0.0.1:{port}"), token)
    }

    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.client.request(method, format!("{}{path}", self.origin)).header("x-kestrel-token", &self.token)
    }
}

async fn endpoint(state: &Backend) -> Result<Endpoint, String> {
    for _ in 0..200 {
        if let Some(info) = state.info.lock().unwrap().clone() { return Ok(info); }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err("Background service start-up timed out".into())
}

async fn response(req: reqwest::RequestBuilder) -> Result<Value, String> {
    let r = req.timeout(Duration::from_secs(300)).send().await.map_err(|_| "Agent connection failed")?;
    let status = r.status();
    let body: Value = r.json().await.map_err(|_| format!("Agent returned HTTP {status}"))?;
    if let Some(error) = body.get("error").and_then(Value::as_str) { return Err(error.into()); }
    if !status.is_success() { return Err(format!("Agent returned HTTP {status}")); }
    Ok(body)
}

#[tauri::command]
pub(super) async fn agent_rpc(state: State<'_, Backend>, method: String, params: Value) -> Result<Value, String> {
    let ep = endpoint(&state).await?;
    let body = response(ep.request(reqwest::Method::POST, "/rpc").json(&json!({ "method": method, "params": params }))).await?;
    Ok(body.get("result").cloned().unwrap_or(Value::Null))
}

#[tauri::command]
pub(super) async fn agent_upload(state: State<'_, Backend>, request: Request<'_>) -> Result<Value, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected attachment bytes".into()); };
    if bytes.len() > 100 * 1024 * 1024 { return Err("File is too large".into()); }
    let header = |key| request.headers().get(key).and_then(|v| v.to_str().ok()).unwrap_or("");
    let name = urlencoding::decode(header("x-file-name")).map_err(|_| "Invalid attachment name")?.into_owned();
    let mut part = reqwest::multipart::Part::bytes(bytes.clone()).file_name(name);
    if !header("x-file-type").is_empty() {
        part = part.mime_str(header("x-file-type")).map_err(|_| "Invalid attachment type")?;
    }
    let form = reqwest::multipart::Form::new().text("sessionId", header("x-session-id").to_owned()).part("file", part);
    let ep = endpoint(&state).await?;
    response(ep.request(reqwest::Method::POST, "/upload").multipart(form)).await
}

pub(super) type Streams = std::sync::Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>;

#[tauri::command]
pub(super) async fn agent_events_connect(state: State<'_, Backend>, stream_id: String, channel: Channel<Value>) -> Result<(), String> {
    let ep = endpoint(&state).await?;
    let mut response = tokio::time::timeout(Duration::from_secs(10), ep.request(reqwest::Method::GET, "/ipc/events").send()).await
        .map_err(|_| "Agent event connection timed out")?.map_err(|_| "Agent event connection failed")?
        .error_for_status().map_err(|_| "Agent refused event connection")?;
    let (stop, mut cancel) = oneshot::channel();
    let streams = state.streams.clone();
    {
        let mut active = streams.lock().unwrap();
        if active.len() >= 16 || active.contains_key(&stream_id) { return Err("Too many agent event connections".into()); }
        active.insert(stream_id.clone(), stop);
    }
    tauri::async_runtime::spawn(async move {
        let mut line = Vec::new();
        'read: loop {
            let bytes = tokio::select! {
                _ = &mut cancel => return,
                next = tokio::time::timeout(Duration::from_secs(20), response.chunk()) => match next { Ok(Ok(Some(bytes))) => bytes, _ => break },
            };
            for part in bytes.split_inclusive(|b| *b == b'\n') {
                if line.len() + part.len() > 128 * 1024 * 1024 { break 'read; }
                line.extend_from_slice(part);
                if part.last() == Some(&b'\n') {
                    if line.len() > 1 {
                        let Ok(event) = serde_json::from_slice::<Value>(&line) else { break 'read; };
                        if channel.send(json!({ "event": event })).is_err() { break 'read; }
                    }
                    line.clear();
                }
            }
        }
        streams.lock().unwrap().remove(&stream_id);
        let _ = channel.send(json!({ "closed": true }));
    });
    Ok(())
}

#[tauri::command]
pub(super) fn agent_events_disconnect(state: State<'_, Backend>, stream_id: String) {
    if let Some(stop) = state.streams.lock().unwrap().remove(&stream_id) { let _ = stop.send(()); }
}
