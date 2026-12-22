// Per-Mac localStorage snapshot cache so mobile cold launches open straight into the UI
// while silently connecting and reconciling in the background.
import type { AppInfo, AppSettings, CompactionInfo, ModelConfig, ProviderConfig, SessionInfo, StoredMessage } from "@shared/protocol"
import { isMobileApp } from "../platform"

const MAX_CACHE_BYTES = 220_000
const MAX_CACHED_MESSAGES = 60
const SAVE_THROTTLE_MS = 2000

export interface CachedMacSnapshot {
  savedAt: number
  appInfo: AppInfo | null
  settings: AppSettings
  sessions: SessionInfo[]
  providers: ProviderConfig[]
  models: ModelConfig[]
  activeDetail?: {
    id: string
    session: SessionInfo
    messages: StoredMessage[]
    compactions: CompactionInfo[]
  }
}

const cacheKey = (fingerprint: string) => `kestrel-cache:${fingerprint}`

export function readMacCache(fingerprint: string): CachedMacSnapshot | null {
  if (!isMobileApp || !fingerprint || typeof localStorage === "undefined") return null
  try {
    const raw = localStorage.getItem(cacheKey(fingerprint))
    if (!raw) return null
    const parsed = JSON.parse(raw) as CachedMacSnapshot
    if (!parsed || typeof parsed !== "object" || !parsed.settings || !Array.isArray(parsed.sessions)) return null
    return parsed
  } catch {
    return null
  }
}

export function writeMacCache(fingerprint: string, snapshot: CachedMacSnapshot) {
  if (!isMobileApp || !fingerprint || typeof localStorage === "undefined") return
  try {
    let payload: CachedMacSnapshot = snapshot
    if (payload.activeDetail && payload.activeDetail.messages.length > MAX_CACHED_MESSAGES) {
      payload = {
        ...payload,
        activeDetail: {
          ...payload.activeDetail,
          messages: payload.activeDetail.messages.slice(-MAX_CACHED_MESSAGES),
        },
      }
    }
    let json = JSON.stringify(payload)
    if (json.length > MAX_CACHE_BYTES && payload.activeDetail) {
      payload = {
        ...payload,
        activeDetail: {
          ...payload.activeDetail,
          messages: payload.activeDetail.messages.slice(-20),
        },
      }
      json = JSON.stringify(payload)
    }
    if (json.length > MAX_CACHE_BYTES && payload.activeDetail) {
      const { activeDetail: _, ...withoutDetail } = payload
      json = JSON.stringify(withoutDetail)
    }
    if (json.length <= MAX_CACHE_BYTES) {
      localStorage.setItem(cacheKey(fingerprint), json)
    }
  } catch {}
}

export function clearMacCache(fingerprint: string | undefined) {
  if (!fingerprint || typeof localStorage === "undefined") return
  try {
    localStorage.removeItem(cacheKey(fingerprint))
  } catch {}
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
let pendingSave: (() => void) | null = null

export function scheduleCacheWrite(fn: () => void) {
  if (!isMobileApp) return
  pendingSave = fn
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    const run = pendingSave
    pendingSave = null
    run?.()
  }, SAVE_THROTTLE_MS)
}

export function buildDetailFromCache(d: NonNullable<CachedMacSnapshot["activeDetail"]>) {
  return {
    session: d.session,
    messages: d.messages,
    compactions: d.compactions,
    approvals: [],
    questions: [],
    streaming: null,
    phase: null,
    runningTools: {},
    queued: [],
    suggestions: d.session.suggestions ?? [],
    compacting: false,
  }
}
