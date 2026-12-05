// The sidebar's bottom line: connection state (or, on phones, which Mac), and settings.
import { Events, invoke } from "@/lib/application"
import { Settings2Icon } from "lucide-react"
import { SidebarFooter } from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { connected, pairedMac } from "@/lib/application/state"
import { isMobileApp } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { MacSwitcher } from "./mac-switcher"
import { UpdateButton } from "./update-button"

export function SidebarStatus() {
  return (
    <SidebarFooter className="pb-[max(0.5rem,var(--inset-bottom))]">
      <UpdateButton />
      <div className="flex items-center gap-1.5 pl-2.5 text-xs pointer-coarse:pr-px">
        <span className={cn("size-1.5 shrink-0 rounded-full", connected.value ? "bg-success" : "bg-destructive")} />
        {isMobileApp && pairedMac.value ? (
          <MacSwitcher />
        ) : (
          <span className="shrink-0 text-sidebar-foreground/80">{connected.value ? t("sidebar.connected") : t("sidebar.connecting")}</span>
        )}
        {import.meta.env.DEV && <span className="shrink-0 rounded bg-warning/15 px-1.5 py-px text-[10px] font-medium tracking-wide text-warning">{t("sidebar.devBuild")}</span>}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="ml-auto shrink-0" aria-label={t("nav.settings")} onClick={() => (invoke(Events["navigation.go"], { name: "settings" }))}>
              <Settings2Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t("nav.settings")} <Kbd>⌘,</Kbd>
          </TooltipContent>
        </Tooltip>
      </div>
    </SidebarFooter>
  )
}
