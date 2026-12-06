// Settings' section list with its search. A column styled like the session sidebar on wide windows, a sideways
import { Events, invoke } from "@/lib/application"
// strip under the header on narrow ones.
import { useEffect, useMemo, useRef } from "preact/hooks"
import { SearchIcon, XIcon } from "lucide-react"
import { Input } from "@/components/ui/input"
import { searchSettings } from "@/components/settings/search"
import { t, type MessageKey } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { SETTINGS_TABS } from "./tabs"

/** The session sidebar's row: same height, inset, type and fills. */
// No colour transition: the session rows have none, and a 150ms fade made the hover fill trail the pointer.
export const sidebarRow = "flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-[13px] pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0"
const rowIdle = "text-muted-foreground hover:bg-sidebar-hover"
const rowActive = "bg-sidebar-accent text-sidebar-accent-foreground"

const open = (tab: string) => (invoke(Events["navigation.go"], { name: "settings", tab }))

export function SettingsNav({ current, layout, query, setQuery }: { current: string; layout: "column" | "strip"; query: string; setQuery: (q: string) => void }) {
  const column = layout === "column"
  const hits = useMemo(() => searchSettings(query, SETTINGS_TABS.map((tb) => tb.key)), [query])
  // In the strip, keep the selected section in view.
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => active.current?.scrollIntoView({ block: "nearest", inline: "nearest" }), [current])
  return (
    <div className={cn("flex min-h-0 flex-col", column && "flex-1")}>
      <div className={column ? "px-2 pb-2" : "px-3 pt-3"}>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            aria-label={t("settings.search")}
            placeholder={t("settings.search")}
            className="h-8 pr-8 pl-8 text-[13px] [&::-webkit-search-cancel-button]:hidden"
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("")
              if (e.key === "Enter" && hits[0]) {
                open(hits[0].tab)
                setQuery("")
              }
            }}
          />
          {query && (
            <button type="button" aria-label={t("common.clear")} className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground pointer-coarse:size-9" onClick={() => setQuery("")}>
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      {query ? (
        <div className={cn("grid content-start gap-px overflow-y-auto p-2", !column && "max-h-[50vh]")}>
          {hits.length === 0 && <div className="px-2.5 py-2 text-[13px] text-muted-foreground">{t("settings.noResults")}</div>}
          {hits.map((h) => (
            <button key={`${h.tab}:${h.label}`} type="button" className={cn(sidebarRow, rowIdle, "h-auto flex-col items-start gap-0 py-1.5 hover:text-sidebar-foreground")} onClick={() => (open(h.tab), setQuery(""))}>
              <span className="w-full truncate text-sidebar-foreground">{h.label}</span>
              <span className="w-full truncate text-xs">{t(`settings.tab.${h.tab}` as MessageKey)}</span>
            </button>
          ))}
        </div>
      ) : column ? (
        <div className="grid content-start gap-px overflow-y-auto px-2 pb-2">
          {SETTINGS_TABS.map((tb) => (
            <button key={tb.key} type="button" aria-current={current === tb.key ? "page" : undefined} onClick={() => open(tb.key)} className={cn(sidebarRow, current === tb.key ? rowActive : rowIdle)}>
              <tb.icon />
              <span className="truncate">{t(`settings.tab.${tb.key}` as MessageKey)}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="flex gap-0.5 overflow-x-auto p-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {SETTINGS_TABS.map((tb) => (
            <button
              key={tb.key}
              ref={current === tb.key ? active : undefined}
              type="button"
              aria-current={current === tb.key ? "page" : undefined}
              onClick={() => open(tb.key)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm whitespace-nowrap transition-colors pointer-coarse:min-h-10",
                current === tb.key ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <tb.icon className="size-4" />
              {t(`settings.tab.${tb.key}` as MessageKey)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
