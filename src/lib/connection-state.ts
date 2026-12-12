// Reactive connection state machine with a quiet grace window so brief route switches
// (LAN <-> Tailscale <-> Server Relay) and micro-drops stay completely invisible to the user.
import { signal } from "@preact/signals"

export type ConnectionPhase = "connected" | "reconnecting" | "offline"
export type ConnectionRoute = "lan" | "tailscale" | "relay" | null

/** Suppresses transient disconnect UI flicker during brief handoffs and hot-swaps. */
const DISCONNECT_GRACE_MS = 2500

export const connectionPhase = signal<ConnectionPhase>("reconnecting")
export const connectionRoute = signal<ConnectionRoute>(null)
export const networkOnline = signal<boolean>(typeof navigator !== "undefined" ? navigator.onLine : true)
export const visibleDisconnected = signal<boolean>(false)
export const reprobing = signal<boolean>(false)
/** Incremented after every full state reconciliation so cards and scroll hooks can repair local state. */
export const resyncEpoch = signal<number>(0)

let graceTimer: ReturnType<typeof setTimeout> | null = null

function clearGrace() {
  if (graceTimer) clearTimeout(graceTimer)
  graceTimer = null
}

export function markConnected() {
  clearGrace()
  connectionPhase.value = "connected"
  visibleDisconnected.value = false
}

export function markDisconnected(offline = false) {
  connectionPhase.value = offline || !networkOnline.value ? "offline" : "reconnecting"
  if (visibleDisconnected.value || graceTimer) return
  graceTimer = setTimeout(() => {
    graceTimer = null
    if (connectionPhase.value !== "connected") visibleDisconnected.value = true
  }, DISCONNECT_GRACE_MS)
}

export function setConnectionRoute(route: ConnectionRoute) {
  connectionRoute.value = route
}

export function setNetworkOnline(online: boolean) {
  networkOnline.value = online
  if (!online && connectionPhase.value !== "connected") {
    connectionPhase.value = "offline"
  } else if (online && connectionPhase.value === "offline") {
    connectionPhase.value = "reconnecting"
  }
}

export function bumpResyncEpoch() {
  resyncEpoch.value++
}

export function resetConnectionState() {
  clearGrace()
  connectionPhase.value = "reconnecting"
  connectionRoute.value = null
  visibleDisconnected.value = false
  reprobing.value = false
}
