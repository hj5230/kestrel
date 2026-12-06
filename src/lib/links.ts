// Links in replies, messages, tool output and settings. Tauri's webview ignores target="_blank" and would otherwise
// navigate the window itself away from the app, so one listener on the document takes every link click: web and mail
// links open in the system's default app (the browser, Mail; Safari on the phone), file paths open on the Mac, and
// nothing ever navigates the window. Failures are logged by scheme only; a URL can carry tokens.
// In rendered replies a web link opens on a double click (or from the icon after it): a single click is easy to make
// by accident while reading or selecting text. Links elsewhere (settings, tool output) open on a single click.
import { toast } from "sonner"
import { Events, invoke } from "./application"
import { t } from "./i18n"
import { logger } from "./log"
import { isDesktopApp, isTauri } from "./platform"

const log = logger("links")
const EXTERNAL = /^(https?:|mailto:)/i
const LOCAL = /^(\/|~\/|file:\/\/)/i

export const isExternalLink = (href: string) => EXTERNAL.test(href)

export async function openLink(href: string) {
  if (!EXTERNAL.test(href)) throw new Error("Only web and mail links can be opened")
  try {
    if (!isTauri) {
      window.open(href, "_blank", "noopener,noreferrer")
      return
    }
    const { openUrl } = await import("@tauri-apps/plugin-opener")
    await openUrl(href)
  } catch (e) {
    log.warn("link could not be opened", { scheme: href.split(":")[0], error: e })
    throw e
  }
}

export function routeExternalLinks() {
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0) return
    const icon = (e.target as Element | null)?.closest?.("[data-open-link]") as HTMLElement | null
    if (icon) {
      e.preventDefault()
      openLink(icon.dataset.openLink!).catch(() => toast.error(t("link.openFailed")))
      return
    }
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
    const href = a?.getAttribute("href")
    // Downloads (blob: and data: links with a download attribute) and in-page anchors behave as usual.
    if (!a || !href || href.startsWith("#") || a.hasAttribute("download")) return
    if (EXTERNAL.test(href)) {
      e.preventDefault()
      if (a.closest(".markdown") && e.detail !== 2) return
      openLink(href).catch(() => toast.error(t("link.openFailed")))
    } else if (LOCAL.test(href) && a.closest(".markdown")) {
      // A path the agent wrote: open it on the Mac; the phone can't reach the Mac's files.
      e.preventDefault()
      if (isDesktopApp) invoke(Events["app.open"], { path: decodeURI(href.replace(/^file:\/\//i, "")) }).catch(() => toast.error(t("link.openFailed")))
    }
  })
  // The second press of a double click on a reply's link would select a word; the link opens instead.
  document.addEventListener("mousedown", (e) => {
    if (e.detail < 2 || e.button !== 0) return
    const a = (e.target as Element | null)?.closest?.(".markdown a[href]")
    if (a && EXTERNAL.test(a.getAttribute("href") ?? "")) e.preventDefault()
  })
}
