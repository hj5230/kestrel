// Keyboard shortcuts as one table: each action's id, label, default keys and what it does. Settings → Shortcuts
// overrides the keys per action (settings.shortcuts), the macOS menu takes its accelerators from here, and the
// window listener handles them where there is no menu bar (the browser, a phone's hardware keyboard).
import type { AppSettings } from "@shared/protocol"
import { appActions } from "./app-actions"
import type { MessageKey } from "./i18n"
import { isDesktopApp, isMac } from "./platform"

/** Keys as written in settings: modifiers then the key, joined by "+", e.g. "Mod+Shift+K". Mod is ⌘ on a Mac. */
export type Keys = string

export interface Shortcut {
  id: string
  label: MessageKey
  keys: Keys
  /** Only where there is a desktop menu bar to own it. */
  desktopOnly?: boolean
}

export const SHORTCUTS: Shortcut[] = [
  { id: "newSession", label: "menu.newSession", keys: "Mod+N" },
  { id: "search", label: "menu.search", keys: "Mod+K" },
  { id: "settings", label: "menu.settings", keys: "Mod+," },
  { id: "toggleSidebar", label: "menu.toggleSidebar", keys: "Mod+B" },
  { id: "zoomIn", label: "menu.zoomIn", keys: "Mod+=" },
  { id: "zoomOut", label: "menu.zoomOut", keys: "Mod+-" },
  { id: "actualSize", label: "menu.actualSize", keys: "Mod+0" },
  { id: "devtools", label: "menu.devtools", keys: "Alt+Mod+I", desktopOnly: true },
]

const MODIFIERS = ["Ctrl", "Alt", "Shift", "Mod"] as const

/** The keys in effect for an action: the user's own, or the default. An empty string means turned off. */
export function keysFor(id: string, s: Pick<AppSettings, "shortcuts"> | null): Keys {
  const own = s?.shortcuts?.[id]
  return typeof own === "string" ? own : SHORTCUTS.find((x) => x.id === id)?.keys ?? ""
}

/** Physical keys, so ⌥ combinations (which type other characters) and keyboard layouts still match. */
function keyName(e: KeyboardEvent): string | null {
  const c = e.code
  if (/^Key[A-Z]$/.test(c)) return c.slice(3)
  if (/^Digit\d$/.test(c)) return c.slice(5)
  const named: Record<string, string> = {
    Equal: "=", Minus: "-", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'",
    BracketLeft: "[", BracketRight: "]", Backquote: "`", Enter: "Enter", Space: "Space", Tab: "Tab",
    ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  }
  if (named[c]) return named[c]
  if (/^F\d{1,2}$/.test(c)) return c
  return null
}

/** The keys a key press makes, or null for a lone modifier or a key that can't be bound. */
export function keysOf(e: KeyboardEvent): Keys | null {
  const key = keyName(e)
  if (!key) return null
  const mods: string[] = []
  if (isMac ? e.ctrlKey : false) mods.push("Ctrl")
  if (e.altKey) mods.push("Alt")
  if (e.shiftKey) mods.push("Shift")
  if (isMac ? e.metaKey : e.ctrlKey) mods.push("Mod")
  return [...mods, key].join("+")
}

/** A shortcut needs ⌘, ⌃ or ⌥, or it would fire while typing. Function keys are the exception. */
export const bindable = (k: Keys) => /^F\d{1,2}$/.test(k.split("+").pop() ?? "") || /(^|\+)(Mod|Ctrl|Alt)\+/.test(k)

/** For display: ⌃⌥⇧⌘K on a Mac, Ctrl+Alt+Shift+K elsewhere. */
export function formatKeys(k: Keys): string {
  if (!k) return ""
  const parts = k.split("+")
  const key = parts.pop()!
  const glyph: Record<string, string> = isMac ? { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Mod: "⌘" } : { Ctrl: "Ctrl+", Alt: "Alt+", Shift: "Shift+", Mod: "Ctrl+" }
  const mods = MODIFIERS.filter((m) => parts.includes(m)).map((m) => glyph[m]).join("")
  const keyGlyph: Record<string, string> = { Up: "↑", Down: "↓", Left: "←", Right: "→", Enter: "↩", Tab: "⇥", Space: "Space" }
  return mods + (keyGlyph[key] ?? key)
}

/** The macOS menu's accelerator format. */
export const accelerator = (k: Keys) => (k ? k.replace(/(^|\+)Mod(?=\+|$)/, "$1CmdOrCtrl") : undefined)

const RUN: Record<string, () => unknown> = {
  newSession: appActions.newSession,
  search: appActions.search,
  settings: appActions.settings,
  toggleSidebar: appActions.toggleSidebar,
  zoomIn: () => appActions.zoom(1),
  zoomOut: () => appActions.zoom(-1),
  actualSize: () => appActions.zoom(0),
  devtools: () => isDesktopApp && import("@tauri-apps/api/core").then((m) => m.invoke("toggle_devtools")).catch(() => {}),
}

/** The action a key press triggers outside the menu bar, if any. */
export function shortcutFor(e: KeyboardEvent, s: Pick<AppSettings, "shortcuts"> | null): (() => unknown) | null {
  const pressed = keysOf(e)
  if (!pressed) return null
  const hit = SHORTCUTS.find((x) => RUN[x.id] && keysFor(x.id, s) === pressed)
  return hit ? RUN[hit.id] : null
}
