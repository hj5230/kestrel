// Settings take the whole window, over the session list rather than inside it: a sidebar of sections styled like
// the session sidebar, and the section itself. Back (or Escape) returns to the page underneath, which stays mounted.
import type { JSX } from "preact"
import { useEffect, useState } from "preact/hooks"
import { ChevronLeftIcon, FileJsonIcon } from "lucide-react"
import { toast } from "sonner"
import { Events, invoke } from "@/lib/application"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ModelsSettings } from "@/components/settings/models"
import { McpSettings } from "@/components/settings/mcp"
import { HistorySettings, MemoryNotes, MemorySettings } from "@/components/settings/memory"
import { MemoryRoutines } from "@/components/settings/memory-routines"
import { MobileSettings } from "@/components/settings/mobile"
import { ConnectionSettings } from "@/components/settings/connection"
import { SettingsNav, sidebarRow } from "@/components/settings/settings-nav"
import { settingsTab, type SettingsTab } from "@/components/settings/tabs"
import { appActions } from "@/lib/app-actions"
import { t, type MessageKey } from "@/lib/i18n"
import { appInfo, settings } from "@/lib/application/state"
import { isDesktopApp, isMacDesktop, isMobileApp, isPhoneShell } from "@/lib/platform"
import { cn } from "@/lib/utils"
import type { AppSettings } from "@shared/protocol"
import { About } from "../components/settings/about"
import { Automation } from "../components/settings/automation"
import { Plugins } from "../components/settings/plugins"
import { General } from "../components/settings/general"
import { Permissions } from "../components/settings/permissions"
import { Shortcuts } from "../components/settings/shortcuts"
import { Skills, Instructions } from "../components/settings/skills"

/** What each section shows, top to bottom. Sections built from several former pages list them in order. */
const SECTIONS: Record<SettingsTab, (s: AppSettings) => JSX.Element[]> = {
  general: (s) => [<General s={s} />, <Automation s={s} />],
  providers: () => [<ModelsSettings />],
  permissions: (s) => [<Permissions s={s} />],
  personalization: (s) => [<Instructions s={s} />],
  capabilities: (s) => [<Skills s={s} />, <McpSettings />],
  plugins: (s) => [<Plugins s={s} />],
  memory: (s) => [<MemorySettings s={s} />, <MemoryRoutines s={s} />, <HistorySettings s={s} />, <MemoryNotes />],
  connectivity: () => [isMobileApp ? <ConnectionSettings /> : <MobileSettings />],
  shortcuts: (s) => [<Shortcuts s={s} />],
  about: () => [<About />],
}

function Section({ tab, s }: { tab: SettingsTab; s: AppSettings }) {
  return <div className="grid gap-8">{SECTIONS[tab](s).map((el, i) => <div key={i}>{el}</div>)}</div>
}

export function SettingsPage({ tab }: { tab?: string }) {
  const current = settingsTab(tab)
  const s = settings.value!
  const settingsPath = appInfo.value?.settingsPath
  const [query, setQuery] = useState("")
  // Escape leaves Settings, unless a dialog or menu took it first (Radix marks it handled) or a field has focus.
  useEffect(() => {
    // The conversation stays mounted underneath; its composer must not keep focus and take Escape (which stops a run).
    const focused = document.activeElement
    if (focused instanceof HTMLElement && !focused.closest("[data-settings]")) focused.blur()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return
      appActions.closeSettings()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  return (
    <div data-settings className="absolute inset-0 z-40 flex bg-background">
      <aside className="hidden w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex">
        <div data-tauri-drag-region={isDesktopApp || undefined} className={cn("shrink-0", isMacDesktop ? "h-9" : "h-2")} />
        <div className="p-2">
          <button type="button" onClick={appActions.closeSettings} className={cn(sidebarRow, "text-muted-foreground hover:bg-sidebar-hover")}>
            <ChevronLeftIcon />
            {t("common.back")}
          </button>
        </div>
        <SettingsNav current={current} layout="column" query={query} setQuery={setQuery} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header data-tauri-drag-region={isDesktopApp || undefined} className="flex h-[calc(3rem+var(--inset-top))] shrink-0 items-center gap-2 border-b px-2.5 pt-[var(--inset-top)] md:px-6 pointer-coarse:px-[5px]">
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground md:hidden" aria-label={t("common.back")} onClick={appActions.closeSettings}>
            <ChevronLeftIcon />
          </Button>
          <span className="truncate text-sm font-medium">{t(`settings.tab.${current}` as MessageKey)}</span>
          {!isPhoneShell && settingsPath && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-muted-foreground hover:text-foreground"
                  onClick={() => invoke(Events["app.open"], { path: settingsPath }).catch((e) => toast.error(String(e)))}
                >
                  <FileJsonIcon />
                  {t("settings.openSettingsFile")}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="end" className="max-w-xs">
                {t("settings.settingsFileDesc")}
              </TooltipContent>
            </Tooltip>
          )}
        </header>
        <div className="shrink-0 border-b md:hidden">
          <SettingsNav current={current} layout="strip" query={query} setQuery={setQuery} />
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-4 py-6 pb-[max(1.5rem,var(--inset-bottom))] md:px-8 md:py-8">
            <Section tab={current} s={s} />
          </div>
        </div>
      </div>
    </div>
  )
}
