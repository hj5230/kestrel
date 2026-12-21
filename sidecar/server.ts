// The sidecar's HTTP and WebSocket API: one RPC endpoint dispatching to the handlers in rpc/, uploads, and
// the event stream. Native desktop uses a private socket; paired phones reach it through remote.ts.
import type { Server, WebSocketHandler } from "bun";
import fs from "node:fs";
import { localEventStream } from "./ipc/events";
import * as store from "./db";
import { HOME, SHELL, which } from "./env";
import { settingsFilePath } from "./db/settings-file";
import { currentSeq, instanceId, replaySince, subscribe } from "./hub";
import { slimMessage } from "./agent/detail-window";
import type { ServerEvent } from "../shared/protocol";
import { st } from "./i18n";
import { mcpStatuses } from "./mcp";
import { storeUpload, UploadError } from "./uploads";
import { appInfo, setAppInfo } from "./app-info";
import { appHandlers } from "./rpc/app";
import { modelHandlers } from "./rpc/models";
import { sessionHandlers } from "./rpc/sessions";
import { extensionHandlers } from "./rpc/extensions";
import { fileHandlers } from "./rpc/files";
import { routineHandlers } from "./rpc/routines";
import { updateHandlers } from "./rpc/update";
import { logHandlers } from "./rpc/log";
import { logger } from "./log";
import type { Caller, Handler } from "./rpc/types";

export type { Caller } from "./rpc/types";

import { version as VERSION } from "../package.json";

const handlers: Record<string, Handler> = { ...appHandlers, ...modelHandlers, ...sessionHandlers, ...extensionHandlers, ...fileHandlers, ...routineHandlers, ...updateHandlers, ...logHandlers };

const log = logger("rpc");
// Log writes are the log itself and the stream is chatty; neither is worth a record per call.
const QUIET = new Set(["log.write", "app.info", "settings.get", "remote.status", "update.status"]);
const SLOW_MS = 1500;

export interface SocketData {
  caller: Caller;
  unsub?: () => void;
  resume?: { afterSeq: number; instanceId: string | null };
}

export function registerHandlers(extra: Record<string, Handler>) {
  for (const [name, handler] of Object.entries(extra)) {
    if (Object.hasOwn(handlers, name)) throw new Error(`Duplicate RPC method: ${name}`);
    handlers[name] = handler;
  }
}

// A paired phone gets the full agent API, but must not be able to pair or revoke devices.
// files.describe turns an arbitrary path into a file's name and size, so it stays on the desktop:
// a paired phone uploads through /upload instead, and must not be able to probe the Mac's files.
// Updating the Mac's app is the Mac's decision too.
const localOnly = (method: string) =>
  method.startsWith("remote.") || method === "files.describe" || method === "files.import" || method === "files.preview" || method === "update.check";

async function dispatch(body: any, caller: Caller, headers: Record<string, string>): Promise<Response> {
  const method = String(body?.method ?? "");
  const h = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
  if (!h || (caller.remote && localOnly(method))) {
    log.warn("rpc rejected", { method, remote: caller.remote, deviceId: caller.deviceId, known: !!h });
    return Response.json({ error: `unknown method ${method}` }, { status: 404, headers });
  }
  const t0 = performance.now();
  try {
    const result = await h(body.params ?? {}, caller);
    const ms = Math.round(performance.now() - t0);
    if (ms >= SLOW_MS) log.warn("slow rpc", { method, ms, remote: caller.remote });
    else if (!QUIET.has(method)) log.debug("rpc", { method, ms, remote: caller.remote });
    return Response.json({ result: result ?? null }, { headers });
  } catch (e: any) {
    log.warn("rpc failed", { method, ms: Math.round(performance.now() - t0), remote: caller.remote, deviceId: caller.deviceId, error: e });
    return Response.json({ error: e?.message ?? String(e) }, { headers });
  }
}

async function upload(req: Request, headers: Record<string, string>): Promise<Response> {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "invalid multipart body" }, { status: 400, headers });
  }
  const sessionId = String(form.get("sessionId") ?? "");
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: st("uploadMissingFile") }, { status: 400, headers });
  try {
    const result = await storeUpload({
      dataDir: appInfo().dataDir,
      sessionId,
      fileName: file.name || "file",
      mimeType: file.type || undefined,
      stream: file.stream(),
      sizeHint: Number.isFinite(file.size) ? file.size : undefined,
    });
    return Response.json(result, { headers });
  } catch (e: any) {
    if (e instanceof UploadError) log.warn("upload refused", { sessionId, name: file.name, status: e.status, reason: e.message });
    if (e instanceof UploadError) return Response.json({ error: e.message }, { status: e.status, headers });
    log.error("upload failed", { sessionId, name: file.name, error: e });
    return Response.json({ error: e?.message ?? String(e) }, { status: 500, headers });
  }
}

/** Serves /events, /rpc, /upload and /health for a caller that has already been authenticated. */
export async function handleApi(
  req: Request,
  server: Server<SocketData>,
  caller: Caller,
  headers: Record<string, string> = {},
): Promise<Response | undefined> {
  const url = new URL(req.url);
  if (url.pathname === "/events") {
    const wantsResume = url.searchParams.get("resume") === "1";
    const afterSeq = Number(url.searchParams.get("afterSeq") ?? "0") || 0;
    const clientInstance = url.searchParams.get("instance") || null;
    const resume = wantsResume ? { afterSeq, instanceId: clientInstance } : undefined;
    if (server.upgrade(req, { data: { caller, resume } })) return undefined;
    return new Response("upgrade failed", { status: 400, headers });
  }
  if (url.pathname === "/rpc" && req.method === "POST") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "invalid json" }, { status: 400, headers });
    }
    server.timeout(req, 0);
    return dispatch(body, caller, headers);
  }
  if (url.pathname === "/upload" && req.method === "POST") return upload(req, headers);
  if (url.pathname === "/health") return new Response("ok", { headers });
  return new Response("not found", { status: 404, headers });
}

export const socketHandlers: WebSocketHandler<SocketData> = {
  idleTimeout: 120,
  sendPings: true,
  open(ws) {
    log.info("event stream opened", { remote: ws.data.caller.remote, deviceId: ws.data.caller.deviceId, resume: !!ws.data.resume });
    // A phone gets new messages without their large pictures, like sessions.get; it asks for a picture when shown.
    const out = (e: ServerEvent): ServerEvent =>
      ws.data.caller.remote && e.type === "message_appended" ? { ...e, stored: slimMessage(e.stored) } : e;
    if (ws.data.resume) {
      const res = replaySince(ws.data.resume.instanceId, ws.data.resume.afterSeq);
      ws.send(JSON.stringify({
        type: "sync",
        mode: res.mode,
        instanceId,
        seq: res.seq,
        replayed: res.mode === "resumed" ? res.events.length : undefined,
      }));
      if (res.mode === "resumed") {
        for (const item of res.events) ws.send(JSON.stringify({ ...out(item.event), _seq: item.seq }));
      } else {
        ws.send(JSON.stringify({ type: "mcp_status", servers: mcpStatuses(), _seq: res.seq }));
      }
      ws.data.unsub = subscribe((e, s) => ws.send(JSON.stringify({ ...out(e), _seq: s })));
    } else {
      ws.data.unsub = subscribe((e) => ws.send(JSON.stringify(out(e))));
      ws.send(JSON.stringify({ type: "mcp_status", servers: mcpStatuses() }));
    }
  },
  message(ws, raw) {
    if (typeof raw !== "string") return;
    try {
      const msg = JSON.parse(raw);
      if (msg?.type === "ping") ws.send(JSON.stringify({ type: "pong", seq: currentSeq(), instanceId }));
    } catch {}
  },
  close(ws, code) {
    log.info("event stream closed", { remote: ws.data.caller.remote, deviceId: ws.data.caller.deviceId, code });
    ws.data.unsub?.();
  },
};

export function startServer(opts: { port: number; token: string; dataDir: string; dev: boolean; socket?: string; native?: boolean }) {
  setAppInfo({
    version: VERSION,
    dataDir: opts.dataDir,
    dbPath: store.dbPath,
    settingsPath: settingsFilePath(),
    home: HOME,
    platform: process.platform,
    dev: opts.dev,
    ripgrep: !!which("rg"),
    shell: SHELL,
  });

  const cors = (req: Request) => ({
    "Access-Control-Allow-Origin": req.headers.get("origin") ?? "*",
    "Access-Control-Allow-Headers": "content-type, x-kestrel-token",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
  });

  const native = !!opts.socket || !!opts.native;
  const fetch = (req: Request, server: Server<SocketData>) => {
    const headers = native ? {} : cors(req);
    if (!native && req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const url = new URL(req.url);
    const token = req.headers.get("x-kestrel-token") ?? (!native ? url.searchParams.get("token") : null);
    if (token !== opts.token) {
      log.warn("local request with a wrong token", { path: url.pathname });
      return new Response("unauthorized", { status: 401, headers });
    }
    if (native && url.pathname === "/ipc/events" && req.method === "GET") {
      return localEventStream();
    }
    return handleApi(req, server, { remote: false }, headers);
  };
  if (opts.socket) {
    // The shell creates an exclusive mode-0700 directory. Watch reloads reuse its socket name.
    fs.rmSync(opts.socket, { force: true });
    return Bun.serve<SocketData>({ unix: opts.socket, fetch, websocket: socketHandlers });
  }
  return Bun.serve<SocketData>({ hostname: "127.0.0.1", port: opts.port, idleTimeout: 255, fetch, websocket: socketHandlers });
}
