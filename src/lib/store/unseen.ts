// Cross-device unread session state: authoritative on the sidecar (`session.unread`), mirrored locally into
// `unseen` for instant UI updates, and auto-cleared whenever the active visible chat finishes or regains focus.
import { signal } from "@preact/signals"
import type { SessionInfo } from "@shared/protocol"
import { rpc } from "../api"
import { isMobileApp } from "../platform"
import { getRouteHost, patchDetail, route, sessions } from "../store"

const unseenKey = () => {
  const host = getRouteHost()
  return isMobileApp && host ? `kestrel-unseen:${host}` : "kestrel-unseen"
}

export function loadUnseen(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(unseenKey()) ?? "[]")
    return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [])
  } catch {
    return new Set()
  }
}

export const unseen = signal<Set<string>>(new Set())

export function isViewingChat(id: string): boolean {
  return route.value.name === "chat" && route.value.sessionId === id && (typeof document === "undefined" || document.visibilityState !== "hidden")
}

export function setUnseen(next: Set<string>) {
  unseen.value = next
  try {
    localStorage.setItem(unseenKey(), JSON.stringify([...next]))
  } catch {}
}

export function markSeen(id: string) {
  const cur = sessions.value.find((s) => s.id === id)
  const hadLocal = unseen.value.has(id)
  const hadServer = !!cur?.unread
  if (!hadLocal && !hadServer) return
  if (hadLocal) {
    const next = new Set(unseen.value)
    next.delete(id)
    setUnseen(next)
  }
  if (hadServer) {
    sessions.value = sessions.value.map((s) => (s.id === id ? { ...s, unread: false } : s))
    patchDetail(id, (d) => ({ ...d, session: { ...d.session, unread: false } }))
  }
  void rpc("sessions.markRead", { id }).catch(() => {})
}

export function syncSessionsList(raw: SessionInfo[], legacyMissed: string[] = []) {
  const hasServerUnread = raw.some((s) => s.unread !== undefined)
  const toClear: string[] = []
  const list = raw.map((s) => {
    if (s.unread && isViewingChat(s.id)) {
      toClear.push(s.id)
      return { ...s, unread: false }
    }
    return s
  })
  sessions.value = list
  if (hasServerUnread || raw.length === 0) {
    setUnseen(new Set(list.filter((s) => s.unread).map((s) => s.id)))
  } else if (legacyMissed.length) {
    const next = new Set(unseen.value)
    for (const id of legacyMissed) next.add(id)
    setUnseen(next)
  }
  for (const id of toClear) void rpc("sessions.markRead", { id }).catch(() => {})
}

export function wireUnseenTracking() {
  const check = () => {
    if (route.value.name === "chat" && (typeof document === "undefined" || document.visibilityState !== "hidden")) {
      markSeen(route.value.sessionId)
    }
  }
  route.subscribe(check)
  if (typeof window !== "undefined") {
    window.addEventListener("focus", check)
    document.addEventListener("visibilitychange", check)
  }
}
