// How the window looks: light or dark, the text and code fonts, the interface scale and the conversation width.
// Settings hold the choice; this puts it on <html> (a class, data attributes the CSS reads) and the webview's zoom.
// The last choice is also kept locally so the first paint after launch already matches.
import type { AppSettings } from "@shared/protocol"
import { isDesktopApp } from "./platform"

type Look = Pick<AppSettings, "theme" | "font" | "codeFont" | "uiScale" | "transcriptWidth">

const KEY = "kestrel-theme"
/** The steps the View menu and Settings → General offer. */
export const UI_SCALES = [0.75, 0.85, 0.9, 1, 1.1, 1.25, 1.5]

const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null
let last: Look | null = null
let zoom = 1

async function setZoom(scale: number) {
  if (scale === zoom) return
  zoom = scale
  // The desktop webview zooms natively (crisp, and window-sized layout follows); elsewhere CSS zoom does the same.
  if (isDesktopApp) {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview")
    await getCurrentWebview().setZoom(scale)
  } else {
    document.documentElement.style.zoom = scale === 1 ? "" : String(scale)
  }
}

function paint(look: Look, dark: boolean) {
  const root = document.documentElement
  root.classList.toggle("dark", dark)
  root.style.colorScheme = dark ? "dark" : "light"
  root.dataset.font = look.font
  root.dataset.codeFont = look.codeFont
  root.dataset.transcriptWidth = look.transcriptWidth
}

export function applyAppearance(s: Look | null) {
  if (s) last = s
  const look = last
  if (!look) return
  const dark = look.theme === "dark" || (look.theme === "system" && !!media?.matches)
  paint(look, dark)
  void setZoom(look.uiScale).catch(() => {})
  if (isDesktopApp) {
    void import("@tauri-apps/api/window")
      .then((m) => m.getCurrentWindow().setTheme(look.theme === "system" ? null : dark ? "dark" : "light"))
      .catch(() => {})
  }
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...look, dark }))
  } catch {}
}

/** Before the first render: the look from the last run, so the window doesn't flash the defaults. */
export function restoreAppearance() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null")
    if (!saved) return
    paint({ theme: "system", font: "google", codeFont: "google", uiScale: 1, transcriptWidth: "wide", ...saved }, !!saved.dark)
  } catch {}
}

media?.addEventListener("change", () => applyAppearance(null))
