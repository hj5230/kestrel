// The macOS menu bar, laid out as a native app's: app, File, Edit, View, Window and Help. Built here rather than in
// Rust so labels follow the app's language; rebuilt when it changes. Desktop only: the phone has no menu bar.
import { toast } from "sonner"
import { releasePage } from "@shared/version"
import { appActions } from "./app-actions"
import { lang, t } from "./i18n"
import { logger } from "./log"
import { Events, invoke as dispatch } from "./application"

const log = logger("menu")
const REPO = "https://github.com/hj5230/kestrel"
const ZOOM_STEPS = [0.75, 0.85, 1, 1.1, 1.25, 1.5]
const ZOOM_KEY = "kestrel-zoom"

export async function installAppMenu() {
  const [{ Menu, Submenu, MenuItem, PredefinedMenuItem }, { getName }, { getCurrentWebview }, { invoke }, { openUrl }] = await Promise.all([
    import("@tauri-apps/api/menu"),
    import("@tauri-apps/api/app"),
    import("@tauri-apps/api/webview"),
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-opener"),
  ])
  const app = await getName()
  const webview = getCurrentWebview()
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))

  let zoom = Number(localStorage.getItem(ZOOM_KEY)) || 1
  const applyZoom = (next: number) => {
    zoom = next
    localStorage.setItem(ZOOM_KEY, String(zoom))
    webview.setZoom(zoom).catch(fail)
  }
  const step = (dir: 1 | -1) => {
    const i = ZOOM_STEPS.findIndex((z) => z >= zoom - 0.001)
    applyZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (i < 0 ? ZOOM_STEPS.length - 1 : i) + dir))])
  }
  if (zoom !== 1) applyZoom(zoom)

  const sep = () => PredefinedMenuItem.new({ item: "Separator" })
  const item = (text: string, action: () => unknown, accelerator?: string) => MenuItem.new({ text, accelerator, action: () => void action() })
  const native = (kind: "Undo" | "Redo" | "Cut" | "Copy" | "Paste" | "SelectAll" | "Minimize" | "Maximize" | "Fullscreen" | "Hide" | "HideOthers" | "ShowAll" | "CloseWindow" | "Quit" | "Services" | "BringAllToFront", text: string) =>
    PredefinedMenuItem.new({ item: kind, text })
  const open = (url: string) => openUrl(url).catch(fail)

  const build = async () => {
    const appMenu = await Submenu.new({
      text: app,
      items: [
        await PredefinedMenuItem.new({ item: { About: { name: app, version: __APP_VERSION__ } }, text: t("menu.about", { app }) }),
        await item(t("menu.checkUpdates"), () => {
          appActions.about()
          return dispatch(Events["update.check"]).catch(fail)
        }),
        await sep(),
        await item(t("menu.settings"), appActions.settings, "CmdOrCtrl+,"),
        await sep(),
        await native("Services", t("menu.services")),
        await sep(),
        await native("Hide", t("menu.hide", { app })),
        await native("HideOthers", t("menu.hideOthers")),
        await native("ShowAll", t("menu.showAll")),
        await sep(),
        await native("Quit", t("menu.quit", { app })),
      ],
    })
    const file = await Submenu.new({
      text: t("menu.file"),
      items: [await item(t("menu.newSession"), appActions.newSession, "CmdOrCtrl+N"), await sep(), await native("CloseWindow", t("menu.closeWindow"))],
    })
    const edit = await Submenu.new({
      text: t("menu.edit"),
      items: [
        await native("Undo", t("menu.undo")),
        await native("Redo", t("menu.redo")),
        await sep(),
        await native("Cut", t("menu.cut")),
        await native("Copy", t("menu.copy")),
        await native("Paste", t("menu.paste")),
        await native("SelectAll", t("menu.selectAll")),
      ],
    })
    const view = await Submenu.new({
      text: t("menu.view"),
      items: [
        await item(t("menu.toggleSidebar"), appActions.toggleSidebar, "CmdOrCtrl+B"),
        await item(t("menu.search"), appActions.search, "CmdOrCtrl+K"),
        await sep(),
        await item(t("menu.actualSize"), () => applyZoom(1), "CmdOrCtrl+0"),
        await item(t("menu.zoomIn"), () => step(1), "CmdOrCtrl+="),
        await item(t("menu.zoomOut"), () => step(-1), "CmdOrCtrl+-"),
        await sep(),
        await native("Fullscreen", t("menu.fullScreen")),
        await sep(),
        await item(t("menu.devtools"), () => invoke("toggle_devtools").catch(fail), "Alt+CmdOrCtrl+I"),
      ],
    })
    const windowMenu = await Submenu.new({
      text: t("menu.window"),
      items: [await native("Minimize", t("menu.minimize")), await native("Maximize", t("menu.zoom")), await sep(), await native("BringAllToFront", t("menu.bringAllToFront"))],
    })
    const help = await Submenu.new({
      text: t("menu.help"),
      items: [
        await item(t("menu.releaseNotes"), () => open(releasePage(__APP_VERSION__))),
        await item(t("menu.github", { app }), () => open(REPO)),
        await item(t("menu.reportIssue"), () => open(`${REPO}/issues/new`)),
        await sep(),
        await item(t("menu.showLogs"), () => dispatch(Events["logs.reveal"]).catch(fail)),
      ],
    })
    const menu = await Menu.new({ items: [appMenu, file, edit, view, windowMenu, help] })
    await menu.setAsAppMenu()
    // AppKit lists the open windows in this menu, and adds its search field to Help.
    await windowMenu.setAsWindowsMenuForNSApp()
    await help.setAsHelpMenuForNSApp()
  }

  await build()
  let first = true
  lang.subscribe(() => {
    if (first) return void (first = false)
    build().catch((e) => log.warn("menu could not be rebuilt", { error: e }))
  })
}
