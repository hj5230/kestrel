import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { BarChart3Icon, MessageSquareIcon, MoonIcon, PlugIcon, Settings2Icon, SquarePenIcon, SunIcon, TextSearchIcon, CpuIcon } from "lucide-react"
import type { SearchHit } from "@shared/protocol"
import { blurOnScroll } from "@/components/chat/pickers"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { useIsMobile } from "@/hooks/use-mobile"
import { folderName, relativeTime } from "@/lib/format"
import { appInfo, paletteOpen, sessions, settings } from "@/lib/application/state"
import { t } from "@/lib/i18n"
import { isTouch } from "@/lib/platform"
import { cn } from "@/lib/utils"

export function CommandPalette() {
  const open = paletteOpen.value
  const mobile = isTouch || useIsMobile()
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<SearchHit[]>([])

  useEffect(() => {
    if (!open) setQuery("")
  }, [open])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setHits([])
      return
    }
    const timer = setTimeout(() => invoke(Events["sessions.search"], { query: q, limit: 20 }).then(setHits).catch(() => setHits([])), 180)
    return () => clearTimeout(timer)
  }, [query])

  const setOpen = (o: boolean) => invoke(Events["palette.setOpen"], o)
  const go = (fn: () => void) => {
    fn()
    setOpen(false)
  }
  const dark = settings.value?.theme === "dark" || (settings.value?.theme === "system" && document.documentElement.classList.contains("dark"))

  const body = (
    <Command shouldFilter={true} className={cn(mobile && "min-h-0 flex-1 rounded-none! bg-transparent px-1.5 pt-0 pb-1")}>
      <CommandInput placeholder={t("palette.placeholder")} value={query} onValueChange={setQuery} />
      <CommandList
        className={mobile ? "max-h-none min-h-0 flex-1" : "max-h-[58vh]"}
        onTouchMove={mobile ? blurOnScroll : undefined}
      >
        <CommandEmpty>{t("palette.empty")}</CommandEmpty>
        <CommandGroup heading={t("palette.actions")}>
          <CommandItem onSelect={() => go(() => invoke(Events["navigation.go"], { name: "home" }))}>
            <SquarePenIcon />
            {t("nav.newSession")}
            <CommandShortcut>⌘N</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={() => go(() => invoke(Events["navigation.go"], { name: "usage" }))}>
            <BarChart3Icon />
            {t("nav.usage")}
          </CommandItem>
          <CommandItem onSelect={() => go(() => invoke(Events["navigation.go"], { name: "settings" }))}>
            <Settings2Icon />
            {t("nav.settings")}
            <CommandShortcut>⌘,</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={() => go(() => invoke(Events["navigation.go"], { name: "settings", tab: "providers" }))}>
            <CpuIcon />
            {t("palette.manageModels")}
          </CommandItem>
          <CommandItem onSelect={() => go(() => invoke(Events["navigation.go"], { name: "settings", tab: "capabilities" }))}>
            <PlugIcon />
            {t("palette.manageMcp")}
          </CommandItem>
          <CommandItem onSelect={() => go(() => invoke(Events["settings.update"], { theme: dark ? "light" : "dark" }))}>
            {dark ? <SunIcon /> : <MoonIcon />}
            {dark ? t("palette.toLight") : t("palette.toDark")}
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={t("palette.sessions")}>
          {sessions.value.slice(0, query ? 50 : 8).map((s) => (
            <CommandItem key={s.id} value={`${s.title} ${s.cwd} ${s.id}`} onSelect={() => go(() => invoke(Events["navigation.openSession"], s.id))}>
              <MessageSquareIcon />
              <span className="truncate">{s.title || t("common.untitled")}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {folderName(s.cwd, appInfo.value?.home)} · {relativeTime(s.updatedAt)}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
        {hits.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t("palette.messages")}>
              {hits.map((h, i) => (
                <CommandItem key={`${h.sessionId}-${h.seq}-${i}`} value={`hit ${query} ${h.sessionId} ${h.seq} ${i}`} onSelect={() => go(() => invoke(Events["navigation.openSession"], h.sessionId))}>
                  <TextSearchIcon />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs text-muted-foreground">{h.title || t("common.untitled")}</div>
                    <div className="truncate">
                      {h.snippet
                        .replace(/\s+/g, " ")
                        .split(/(«[^»]*»)/)
                        .map((part, j) =>
                          part.startsWith("«") ? (
                            <mark key={j} className="rounded bg-primary/15 px-0.5 text-foreground">
                              {part.slice(1, -1)}
                            </mark>
                          ) : (
                            part
                          ),
                        )}
                    </div>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </Command>
  )

  if (mobile) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          onOpenAutoFocus={(e) => e.preventDefault()}
          style={{ bottom: "var(--kb, 0px)", maxHeight: "min(82vh, calc(var(--app-height, 100dvh) - 24px))" }}
          className="gap-0 overflow-hidden overscroll-contain rounded-t-2xl p-0 pb-[max(0.5rem,var(--inset-bottom))] [html.keyboard-open_&]:pb-1"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{t("palette.title")}</SheetTitle>
            <SheetDescription>{t("palette.desc")}</SheetDescription>
          </SheetHeader>
          {body}
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title={t("palette.title")} description={t("palette.desc")} className="top-[14vh] sm:max-w-xl">
      {body}
    </CommandDialog>
  )
}
