// Bridge to Aviary's native iOS edit menu customization (`bird-remote/src/edit_menu.rs`).
// On desktop/web this module is a no-op.
import { isMobileApp } from "./platform"

declare global {
  interface Window {
    __aviaryQuoteSelection?: () => void
  }
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>

let invokePromise: Promise<InvokeFn | null> | null = null
let lastEnabled: boolean | null = null
let lastTitle: string | undefined

function getInvoke(): Promise<InvokeFn | null> {
  if (!isMobileApp) return Promise.resolve(null)
  if (!invokePromise) {
    invokePromise = import("@tauri-apps/api/core")
      .then((m) => m.invoke as InvokeFn)
      .catch(() => null)
  }
  return invokePromise
}

// Warm up the dynamic import on mobile so the first selectionchange hits native immediately.
if (isMobileApp) void getInvoke()

export function setNativeQuoteMenu(enabled: boolean, title?: string) {
  if (!isMobileApp) return
  if (lastEnabled === enabled && (title === undefined || lastTitle === title)) return
  lastEnabled = enabled
  if (title !== undefined) lastTitle = title
  void getInvoke().then((invoke) =>
    invoke?.("aviary_edit_menu", { enabled, title: lastTitle }).catch(() => {}),
  )
}

export function registerNativeQuoteHandler(handler: () => void): () => void {
  if (!isMobileApp || typeof window === "undefined") return () => {}
  window.__aviaryQuoteSelection = handler
  return () => {
    if (window.__aviaryQuoteSelection === handler) {
      delete window.__aviaryQuoteSelection
    }
  }
}
