declare global {
  interface Window {
    /** Injected by the mobile shell before any page script runs. */
    __KESTREL_PLATFORM__?: "mobile"
  }
}

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

/**
 * The phone app: a remote control for the agent on a paired desktop. There is no local backend and
 * the desktop's file system is not reachable from here (no Finder/Explorer, no native folder pickers).
 */
export const isMobileApp = isTauri && window.__KESTREL_PLATFORM__ === "mobile"

/** The desktop app, with the agent running as a local sidecar. */
export const isDesktopApp = isTauri && !isMobileApp

const platformStr = typeof navigator !== "undefined" ? navigator.platform || navigator.userAgent : ""

export const isMac = /Mac|iPhone|iPad/.test(platformStr)

export const isWindows = /Win/i.test(platformStr)

/** macOS desktop window (overlay titlebar with left traffic lights and global macOS menu bar). */
export const isMacDesktop = isDesktopApp && isMac

/** Touch-first device (phone, tablet): no hover, software keyboard. */
export const isTouch = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches

/** Dev only: the phone interface framed as an iPhone in a desktop browser (lib/device-preview.ts). */
export const devicePreview = import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("device")

/** Laid out as the phone app: the app itself, or the device preview. Pairing and native calls stay on isMobileApp. */
export const isPhoneShell = isMobileApp || devicePreview
