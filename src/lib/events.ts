// Resilient event stream: cursor-aware resume (`afterSeq`/`instanceId`), jittered backoff,
// interruptible dial attempts, background pause, and native iOS network/lifecycle hooks.
import type { SequencedServerEvent } from "@shared/protocol"
import { appEvents } from "./application/topics"
import { connectionGeneration } from "./connection-generation"
import { checkStreamLiveness, fetchRouteInfo, REVOKED_CLOSE_CODE, transport } from "./api"
import { type ConnectionRoute, setConnectionRoute, setNetworkOnline } from "./connection-state"
import { isMobileApp, isTauri } from "./platform"
import { logger } from "./log"

const log = logger("events")
/** Don't abort a fresh dial attempt when multiple iOS wake hooks fire back-to-back. */
const POKE_INTERRUPT_MIN_MS = 1500

export let close: (() => void) | null = null
export let connecting = false
export let live = false
export let retry = 0
export let retryTimer: ReturnType<typeof setTimeout> | null = null
export let stopped = true
export let hiddenAt = 0

let lastSeq = 0
let instanceId: string | null = null
let openAttempt = 0
let lastOpenStartedAt = 0
let nativeHooksInstalled = false

export function resetCursor() {
  lastSeq = 0
  instanceId = null
}

function trackEventCursor(e: SequencedServerEvent) {
  if (typeof e._seq === "number" && e._seq > lastSeq) lastSeq = e._seq
  if (e.type === "sync") {
    instanceId = e.instanceId
    if (e.seq > lastSeq) lastSeq = e.seq
  }
}

export function setLive(next: boolean) {
  if (live === next) return
  live = next
  if (next) log.info("event stream connected", { afterRetries: retry })
  else log.warn("event stream lost")
  appEvents.publish("backend.connected", next)
}

function jitteredDelay(): number {
  const base = Math.min(5000, 300 * 2 ** retry++)
  return Math.round(base * (0.8 + Math.random() * 0.4))
}

export function scheduleReconnect(delay = jitteredDelay()) {
  if (stopped) return
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = setTimeout(() => {
    retryTimer = null
    void open()
  }, delay)
}

export function pokeReconnect(forceInterrupt = false) {
  if (stopped || live) return
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  retry = 0
  if (forceInterrupt && connecting) {
    if (Date.now() - lastOpenStartedAt < POKE_INTERRUPT_MIN_MS) return
    openAttempt++
    connecting = false
  }
  void open()
}

export async function open() {
  if (stopped || connecting || live) return
  connecting = true
  lastOpenStartedAt = Date.now()
  const generation = connectionGeneration.capture()
  const attempt = ++openAttempt
  try {
    const opened = await transport.openEvents(
      (e) => {
        if (!connectionGeneration.current(generation) || attempt !== openAttempt) return
        trackEventCursor(e)
        appEvents.publish("backend.event", e)
      },
      (code) => {
        if (!connectionGeneration.current(generation) || attempt !== openAttempt) return
        close = null
        setLive(false)
        log.warn("event stream closed", { code })
        if (code === REVOKED_CLOSE_CODE) {
          log.error("this device was revoked by the Mac")
          stopped = true
          appEvents.publish("backend.revoked", undefined)
          return
        }
        scheduleReconnect()
      },
      { afterSeq: lastSeq, instanceId },
    )
    if (!connectionGeneration.current(generation) || stopped || attempt !== openAttempt) {
      opened()
      return
    }
    close = opened
    retry = 0
    setLive(true)
    if (isMobileApp) void fetchRouteInfo().then((r) => r && setConnectionRoute(r.route))
  } catch (e) {
    if (!connectionGeneration.current(generation) || attempt !== openAttempt) return
    log.warn("event stream could not open", { error: e, retry })
    if (/unauthorized/i.test(String(e))) {
      stopped = true
      appEvents.publish("backend.revoked", undefined)
    } else {
      scheduleReconnect()
    }
  } finally {
    if (connectionGeneration.current(generation) && attempt === openAttempt) connecting = false
  }
}

function installNativeHooks() {
  if (nativeHooksInstalled || !isMobileApp || !isTauri) return
  nativeHooksInstalled = true
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen<{ app?: string; route?: ConnectionRoute }>("remote://route", (e) => {
      if (!e.payload?.app || e.payload.app === "kestrel") {
        setConnectionRoute(e.payload?.route ?? null)
      }
    })
    void listen<{ online: boolean }>("remote://network", (e) => {
      const online = !!e.payload?.online
      setNetworkOnline(online)
      if (online && !stopped) {
        if (live) checkStreamLiveness()
        else pokeReconnect(true)
      }
    })
    void listen<{ state: "foreground" | "background" }>("remote://lifecycle", (e) => {
      if (e.payload?.state === "foreground" && !stopped) {
        if (live) checkStreamLiveness()
        else pokeReconnect(true)
      }
    })
  })
}

export function connectEvents() {
  installNativeHooks()
  stopped = false
  retry = 0
  void open()
}

export function disconnectEvents() {
  connectionGeneration.invalidate()
  openAttempt++
  connecting = false
  stopped = true
  resetCursor()
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  close?.()
  close = null
  setLive(false)
}

export const STALE_AFTER_MS = 15_000

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now()
      if (retryTimer) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
      return
    }
    if (stopped) return
    if (live) {
      if (isMobileApp) {
        checkStreamLiveness()
        return
      }
      if (hiddenAt > 0 && Date.now() - hiddenAt > STALE_AFTER_MS) {
        close?.()
        close = null
        setLive(false)
        pokeReconnect(true)
      }
      return
    }
    pokeReconnect(true)
  })
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    setNetworkOnline(true)
    if (!stopped) {
      if (live && isMobileApp) checkStreamLiveness()
      else if (!live) pokeReconnect(true)
    }
  })
  window.addEventListener("offline", () => setNetworkOnline(false))
}
