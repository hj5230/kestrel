// The sidebar's top: new session, search and a More menu (usage and what comes next), under the window's drag area
import { Events, invoke } from "@/lib/application"
// (or the status bar on phones).
import { BarChart3Icon, CableIcon, CalendarClockIcon, MoreHorizontalIcon, PlusIcon, SearchIcon } from "lucide-react"
import { ActionMenu, type MenuNode } from "@/components/action-menu"
import { SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { route } from "@/lib/application/state"
import { isDesktopApp, isPhoneShell } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { rowClass } from "./session-item"

const more = (): MenuNode[] => [
  { kind: "item", label: t("nav.usage"), icon: BarChart3Icon, onSelect: () => (invoke(Events["navigation.go"], { name: "usage" })) },
  { kind: "item", label: t("nav.schedule"), icon: CalendarClockIcon, onSelect: () => {}, disabled: true, hint: t("common.soon") },
  { kind: "item", label: t("nav.connectors"), icon: CableIcon, onSelect: () => {}, disabled: true, hint: t("common.soon") },
]

export function SidebarNav() {
  const r = route.value
  const nav = [
    { key: "home", label: t("nav.newSession"), icon: PlusIcon, kbd: "⌘N", onClick: () => (invoke(Events["navigation.go"], { name: "home" })) },
    { key: "search", label: t("nav.search"), icon: SearchIcon, kbd: "⌘K", onClick: () => (invoke(Events["palette.setOpen"], true)) },
  ]
  return (
    <SidebarHeader className="gap-1 pt-0">
      <div data-tauri-drag-region={isDesktopApp || undefined} className={cn("shrink-0", isPhoneShell ? "h-[max(0.5rem,var(--inset-top))]" : "h-9")} />
      <SidebarMenu>
        {nav.map((n) => (
          <SidebarMenuItem key={n.key}>
            <SidebarMenuButton isActive={r.name === n.key} onClick={n.onClick} className={rowClass}>
              {n.key === "home" ? (
                <span className="flex size-4 shrink-0 items-center justify-center rounded-full ring-1 ring-current">
                  <PlusIcon className="size-2.5!" />
                </span>
              ) : (
                <n.icon />
              )}
              <span className="min-w-0 flex-1 truncate">{n.label}</span>
              {n.kbd && <span className="ml-auto text-[11px] text-muted-foreground/70 opacity-0 group-hover/menu-item:opacity-100 pointer-coarse:hidden">{n.kbd}</span>}
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
        <SidebarMenuItem>
          <ActionMenu
            title={t("nav.more")}
            align="start"
            anchorClassName="w-full"
            className="w-52"
            nodes={more()}
            trigger={
              <SidebarMenuButton isActive={r.name === "usage"} className={rowClass}>
                <MoreHorizontalIcon />
                <span className="min-w-0 flex-1 truncate">{t("nav.more")}</span>
              </SidebarMenuButton>
            }
          />
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarHeader>
  )
}
