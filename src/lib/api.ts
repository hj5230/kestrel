// Select the agent transport: native desktop IPC, native mobile pinned TLS, or browser preview.
import type { FileAttachment, SequencedServerEvent } from "@shared/protocol"
import type { ConnectionRoute } from "./connection-state"
import { isDesktopApp, isMobileApp, isTauri } from "./platform"
import { connectionGeneration } from "./connection-generation"
import { logger } from "./log"
export { connectEvents, disconnectEvents } from "./events"

export { isTauri }

export class RpcError extends Error {}

/** WebSocket close code the Mac uses when this phone's pairing was revoked. */
export const REVOKED_CLOSE_CODE = 4401

/**
 * How the application layer reaches the agent backend, independently of the platform.
 */
export interface OpenEventsOptions {
  afterSeq?: number
  instanceId?: string | null
}

interface Transport {
  rpc(method: string, params: unknown): Promise<unknown>
  /** Resolves once the event stream is live; `onClose` fires when it drops. */
  openEvents(
    onEvent: (e: SequencedServerEvent) => void,
    onClose: (code?: number) => void,
    opts?: OpenEventsOptions,
  ): Promise<() => void>
  upload?(sessionId: string, file: File): Promise<FileAttachment>
}

function httpTransport(): Transport {
  const params = new URLSearchParams(globalThis.location?.search)
  const base = params.get("backend") ?? import.meta.env.VITE_KESTREL_BACKEND ?? "http://127.0.0.1:47821"
  const token = params.get("token") ?? import.meta.env.VITE_KESTREL_TOKEN ?? "dev"

  return {
    async rpc(method, params) {
      const res = await fetch(`${base}/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-kestrel-token": token },
        body: JSON.stringify({ method, params }),
      })
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
      if (body.error) throw new RpcError(body.error)
      return body.result
    },
    async openEvents(onEvent, onClose, opts) {
      const q = new URLSearchParams({ token, resume: "1" })
      if (opts?.afterSeq && opts.afterSeq > 0) q.set("afterSeq", String(opts.afterSeq))
      if (opts?.instanceId) q.set("instance", opts.instanceId)
      const ws = new WebSocket(`${base.replace(/^http/, "ws")}/events?${q}`)
      const early: SequencedServerEvent[] = []
      let ready = false
      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data) as SequencedServerEvent
          if (ready) onEvent(parsed)
          else early.push(parsed)
        } catch {}
      }
      await new Promise<void>((ok, fail) => {
        ws.onopen = () => ok()
        ws.onerror = () => fail(new Error("event stream failed"))
      })
      ws.onclose = (ev) => {
        onClose(ev.code)
      }
      ready = true
      for (const item of early) onEvent(item)
      return () => {
        ws.onclose = null
        ws.close()
      }
    },
    async upload(sessionId, file) {
      const form = new FormData()
      form.set("sessionId", sessionId)
      form.set("file", file)
      const res = await fetch(`${base}/upload`, { method: "POST", headers: { "x-kestrel-token": token }, body: form })
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
      if (!res.ok || body.error) throw new RpcError(body.error ?? `HTTP ${res.status}`)
      return body as FileAttachment
    },
  }
}

function nativeTransport(): Transport {
  const core = import("@tauri-apps/api/core")
  const events = import("@tauri-apps/api/event")
  return {
    async rpc(method, params) {
      const { invoke } = await core
      try {
        return await invoke("remote_rpc", { method, params })
      } catch (e) {
        throw new RpcError(String(e))
      }
    },
    async openEvents(onEvent, onClose, opts) {
      const [{ invoke }, { listen }] = await Promise.all([core, events])
      const streamId = crypto.randomUUID()
      const unEvent = await listen<{ streamId: string; event: string }>("remote://event", (e) => {
        if (e.payload.streamId !== streamId) return
        try {
          onEvent(JSON.parse(e.payload.event))
        } catch {}
      })
      const unStatus = await listen<{ stream_id: string; connected: boolean; code: number | null }>("remote://status", (e) => {
        if (e.payload.stream_id !== streamId || e.payload.connected) return
        unEvent()
        unStatus()
        onClose(e.payload.code ?? undefined)
      })
      try {
        await invoke("remote_events_connect", {
          streamId,
          afterSeq: opts?.afterSeq ?? 0,
          instanceId: opts?.instanceId ?? null,
        })
      } catch (e) {
        unEvent()
        unStatus()
        throw new RpcError(String(e))
      }
      return () => {
        unEvent()
        unStatus()
        invoke("remote_events_disconnect", { streamId }).catch(() => {})
      }
    },
  }
}

function desktopTransport(): Transport {
  const call = async <T>(command: string, params: Parameters<typeof import("@tauri-apps/api/core").invoke>[1], options?: { headers: Record<string, string> }) => {
    const { invoke } = await import("@tauri-apps/api/core")
    try { return await invoke<T>(command, params, options) } catch (e) { throw new RpcError(String(e)) }
  }
  return {
    rpc: (method, params) => call("agent_rpc", { method, params }),
    async openEvents(onEvent, onClose) {
      const { Channel } = await import("@tauri-apps/api/core")
      const streamId = crypto.randomUUID()
      const channel = new Channel<{ event: SequencedServerEvent } | { closed: true }>()
      let active = true
      let ready = false
      let earlyClose = false
      channel.onmessage = (message) => {
        if (!active) return
        if ("event" in message) onEvent(message.event)
        else if (ready) { active = false; onClose() }
        else earlyClose = true
      }
      await call("agent_events_connect", { streamId, channel })
      if (earlyClose) { active = false; throw new RpcError("Agent event stream closed") }
      ready = true
      return () => {
        active = false
        void call("agent_events_disconnect", { streamId }).catch(() => {})
      }
    },
    async upload(sessionId, file) {
      return call<FileAttachment>("agent_upload", new Uint8Array(await file.arrayBuffer()), {
        headers: { "x-session-id": sessionId, "x-file-name": encodeURIComponent(file.name), "x-file-type": file.type },
      })
    },
  }
}

export const transport = isMobileApp ? nativeTransport() : isDesktopApp ? desktopTransport() : httpTransport()

const log = logger("rpc")
const SLOW_RPC_MS = 3000

export async function rpc<T = any>(method: string, params: unknown = {}): Promise<T> {
  const generation = connectionGeneration.capture()
  const t0 = performance.now()
  let result: unknown
  try {
    result = await transport.rpc(method, params)
  } catch (e) {
    log.warn("call failed", { method, ms: Math.round(performance.now() - t0), error: e })
    throw e
  }
  const ms = Math.round(performance.now() - t0)
  if (ms >= SLOW_RPC_MS) log.warn("slow call", { method, ms })
  else log.debug("call", { method, ms })
  if (!connectionGeneration.current(generation)) {
    log.info("answer dropped: the connection changed", { method })
    throw new RpcError("Connection changed")
  }
  return result as T
}

/** A file waiting to be stored with the session: either bytes from the page, or a path from the native picker. */
export interface StagedFile {
  name: string
  size?: number
  file?: File
  stored?: FileAttachment
  path?: string
}

/** Sends a file to the desktop's per-session upload folder over HTTP. */
export async function uploadFile(sessionId: string, file: File): Promise<FileAttachment> {
  if (!transport.upload) throw new RpcError("File upload is not available on this device")
  try {
    return await transport.upload(sessionId, file)
  } catch (e) {
    log.warn("upload failed", { size: file.size, type: file.type, error: e })
    throw e
  }
}

/** The phone picked a file locally; the shell reads it and posts it to the paired Mac. */
async function uploadFromPhone(sessionId: string, path: string): Promise<FileAttachment> {
  const { invoke } = await import("@tauri-apps/api/core")
  try {
    return await invoke<FileAttachment>("remote_upload", { sessionId, path })
  } catch (e) {
    throw new RpcError(String(e))
  }
}

/** Turns whatever the composer is holding into stored attachments on the Mac that owns the session. */
export async function stageAttachments(sessionId: string, files: StagedFile[]): Promise<FileAttachment[]> {
  const out: FileAttachment[] = []
  for (const f of files) {
    if (f.stored) out.push(f.stored)
    else if (f.file) out.push(await uploadFile(sessionId, f.file))
    else if (f.path) out.push(isMobileApp ? await uploadFromPhone(sessionId, f.path) : await rpc<FileAttachment>("files.import", { sessionId, path: f.path }))
  }
  return out
}

// ---------- mobile route & liveness helpers ----------

export async function fetchRouteInfo(): Promise<{ route: ConnectionRoute; host: string | null; lastError: string | null } | null> {
  if (!isMobileApp) return null
  try {
    const { invoke } = await import("@tauri-apps/api/core")
    return await invoke("remote_route_info")
  } catch {
    return null
  }
}

export async function reprobeRoute(): Promise<ConnectionRoute> {
  if (!isMobileApp) return null
  try {
    const { invoke } = await import("@tauri-apps/api/core")
    const res = await invoke<{ routes?: Record<string, ConnectionRoute> }>("aviary_reprobe", { appId: "kestrel" })
    return res?.routes?.kestrel ?? null
  } catch {
    return null
  }
}

export function checkStreamLiveness() {
  if (!isMobileApp) return
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("remote_events_check_liveness"))
    .catch(() => {})
}
