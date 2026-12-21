// The sidebar's top: new session, search and a More menu (usage and what comes next), under the window's drag area
import { Events, invoke } from "@/lib/application"
// (or the status bar on phones).
import { useEffect, useState } from "preact/hooks"
import { BarChart3Icon, CableIcon, CalendarClockIcon, MoreHorizontalIcon, PlusIcon, SearchIcon } from "lucide-react"
import { ActionMenu, type MenuNode } from "@/components/action-menu"
import { SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { route, routinesRev, settings } from "@/lib/application/state"
import { isDesktopApp, isMacDesktop, isPhoneShell } from "@/lib/platform"
import { formatKeys, keysFor } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { rowClass } from "./session-item"

const more = (unreadCount: number): MenuNode[] => [
  { kind: "item", label: t("nav.usage"), icon: BarChart3Icon, onSelect: () => (invoke(Events["navigation.go"], { name: "usage" })) },
  {
    kind: "item",
    label: t("nav.schedule"),
    icon: CalendarClockIcon,
    onSelect: () => (invoke(Events["navigation.go"], { name: "schedule" })),
    hint: unreadCount > 0 ? String(unreadCount) : undefined,
  },
  { kind: "item", label: t("nav.connectors"), icon: CableIcon, onSelect: () => {}, disabled: true, hint: t("common.soon") },
]

export function SidebarNav() {
  const r = route.value
  const [unreadCount, setUnreadCount] = useState(0)
  useEffect(() => {
    invoke(Events["routines.list"])
      .then((list) => setUnreadCount(list.filter((x) => x.unread).length))
      .catch(() => {})
  }, [routinesRev.value])
  const nav = [
    { key: "home", label: t("nav.newSession"), icon: PlusIcon, kbd: formatKeys(keysFor("newSession", settings.value)), onClick: () => (invoke(Events["navigation.go"], { name: "home" })) },
    { key: "search", label: t("nav.search"), icon: SearchIcon, kbd: formatKeys(keysFor("search", settings.value)), onClick: () => (invoke(Events["palette.setOpen"], true)) },
  ]
  return (
    <SidebarHeader className="gap-1 pt-0">
      <div data-tauri-drag-region={isDesktopApp || undefined} className={cn("shrink-0", isPhoneShell ? "h-[max(0.5rem,var(--inset-top))]" : isMacDesktop ? "h-9" : "h-2")} />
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
            nodes={more(unreadCount)}
            trigger={
              <SidebarMenuButton isActive={r.name === "usage" || r.name === "schedule"} className={rowClass}>
                <MoreHorizontalIcon />
                <span className="min-w-0 flex-1 truncate">{t("nav.more")}</span>
                {unreadCount > 0 && <span className="ml-auto size-1.5 shrink-0 rounded-full bg-primary" aria-label={t("schedule.unread")} />}
              </SidebarMenuButton>
            }
          />
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarHeader>
  )
}
