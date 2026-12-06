// Choosing the working folder: typing a path with completion, recent folders, or the native folder dialog.
import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { FolderIcon, FolderOpenIcon, EyeIcon } from "lucide-react"
import { TriggerChevron, triggerClass } from "./picker-trigger"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command"
import { isDesktopApp } from "@/lib/platform"
import { folderName, shortPath } from "@/lib/format"
import { appInfo } from "@/lib/application/state"
import { t } from "@/lib/i18n"
import { blurOnScroll } from "./pickers"

/** The folder browser itself, so it can sit inside another panel instead of its own popover. */
export function CwdBrowser({ value, onChange, onDone }: { value: string; onChange: (v: string) => void; onDone?: () => void }) {
  const [query, setQuery] = useState("")
  const [recent, setRecent] = useState<string[]>([])
  const [suggest, setSuggest] = useState<string[]>([])
  const home = appInfo.value?.home
  useEffect(() => {
    invoke(Events["fs.recentDirs"]).then(setRecent)
  }, [])
  useEffect(() => {
    if (!query.includes("/") && !query.startsWith("~")) {
      setSuggest([])
      return
    }
    const t = setTimeout(() => invoke(Events["fs.dirs"], { path: query }).then(setSuggest), 120)
    return () => clearTimeout(t)
  }, [query])
  const choose = (p: string) => {
    onChange(p)
    setQuery("")
    onDone?.()
  }
  return (
        <Command shouldFilter={false}>
          <CommandInput placeholder={t("picker.pathPlaceholder")} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-80" onTouchMove={blurOnScroll}>
            {query && (
              <CommandGroup heading={t("picker.useTyped")}>
                <CommandItem value={`__typed ${query}`} onSelect={() => choose(query)}>
                  <FolderOpenIcon />
                  <span className="truncate font-mono text-xs">{query}</span>
                </CommandItem>
              </CommandGroup>
            )}
            {suggest.length > 0 && (
              <CommandGroup heading={t("picker.subdirs")}>
                {suggest.map((d) => (
                  <CommandItem key={d} value={`s ${d}`} onSelect={() => setQuery(d + "/")}>
                    <FolderIcon />
                    <span className="truncate font-mono text-xs">{d}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {!query && recent.length > 0 && (
              <CommandGroup heading={t("picker.recent")}>
                {recent.map((d) => (
                  <CommandItem key={d} value={`r ${d}`} onSelect={() => choose(d)}>
                    <FolderIcon />
                    <span className="truncate">{folderName(d, home)}</span>
                    <span className="ml-auto truncate text-[11px] text-muted-foreground">{d}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {isDesktopApp && (
              <>
                <CommandSeparator />
                {/* The panel's own padding adds to the group's on the sides and bottom; match it above the row. */}
                <CommandGroup className="pt-2">
                  <CommandItem
                    value="__browse"
                    onSelect={async () => {
                      const dir = await invoke(Events["fs.pickDirectory"], value)
                      if (dir) choose(shortPath(dir, home))
                    }}
                  >
                    <EyeIcon />
                    {t("picker.browse")}
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
  )
}

export function CwdPicker({ value, onChange, field }: { value: string; onChange: (v: string) => void; field?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" title={value} className={triggerClass(field, "max-w-60")}>
          {/* Settings rows read as a plain select, like the others on the page. */}
          {!field && <FolderIcon />}
          <span className="truncate">{folderName(value, appInfo.value?.home)}</span>
          <TriggerChevron field={field} chip />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(24rem,calc(100vw-1.5rem))] p-0" align="start">
        {open && <CwdBrowser value={value} onChange={onChange} onDone={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  )
}
