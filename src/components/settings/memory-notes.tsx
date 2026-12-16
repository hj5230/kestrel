// Collapsible kind-grouped memory notes browser under Settings > Memory (collapsed by default, clean human titles).
import { Events, invoke } from "@/lib/application"
import { useEffect, useMemo, useState } from "preact/hooks"
import { BrainIcon, ChevronDownIcon, ChevronRightIcon, FolderOpenIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import type { MemoryKind, MemorySummary } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Panel, Section } from "./layout"
import { relativeTime } from "@/lib/format"
import { t, type MessageKey } from "@/lib/i18n"
import { isMobileApp } from "@/lib/platform"
import { memoryRev } from "@/lib/application/state"
import { MEMORY_DIR, MemoryDialog } from "./memory-dialog"

const KIND_ORDER: MemoryKind[] = ["self", "person", "rule", "setting", "period", "event", "project", "knowledge", "journal"]

function humanPeople(m: MemorySummary): string[] {
  if (m.kind === "person") return []
  return (m.tags ?? []).filter((x) => x.startsWith("person:")).map((x) => x.slice(7)).filter(Boolean)
}

export function MemoryNotes() {
  const [list, setList] = useState<MemorySummary[] | null>(null)
  const [q, setQ] = useState("")
  const [openKinds, setOpenKinds] = useState<Set<MemoryKind>>(() => new Set())
  const [editing, setEditing] = useState<MemorySummary | null>(null)
  const [dialog, setDialog] = useState(false)
  const [dialogKey, setDialogKey] = useState(0)

  useEffect(() => {
    invoke(Events["memory.list"])
      .then(setList)
      .catch((e) => toast.error(e.message))
  }, [memoryRev.value])

  const needle = q.trim().toLowerCase()

  const grouped = useMemo(() => {
    const shown = (list ?? []).filter((m) => {
      if (!needle) return true
      const hay = `${m.title} ${m.name} ${m.description} ${m.when ?? ""} ${(m.aliases ?? []).join(" ")} ${(m.tags ?? []).join(" ")}`.toLowerCase()
      return hay.includes(needle)
    })
    const byKind = new Map<MemoryKind, MemorySummary[]>()
    for (const m of shown) byKind.set(m.kind, [...(byKind.get(m.kind) ?? []), m])
    const out: [MemoryKind, MemorySummary[]][] = []
    for (const kind of KIND_ORDER) {
      const items = byKind.get(kind)
      if (!items?.length) continue
      items.sort((a, b) => (kind === "journal" ? b.name.localeCompare(a.name) : b.modifiedAt - a.modifiedAt))
      out.push([kind, items])
    }
    return out
  }, [list, needle])

  const toggleKind = (kind: MemoryKind) => {
    setOpenKinds((prev) => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  const allExpanded = grouped.length > 0 && grouped.every(([k]) => openKinds.has(k))
  const toggleAll = () => setOpenKinds(allExpanded ? new Set() : new Set(grouped.map(([k]) => k)))

  const openEditor = (m: MemorySummary | null) => {
    setEditing(m)
    setDialogKey((k) => k + 1)
    setDialog(true)
  }

  return (
    <Section
      title={list ? t("memory.notesN", { n: list.length }) : t("memory.notes")}
      desc={t("memory.notesDesc", { dir: MEMORY_DIR })}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {list && list.length > 0 && <Input className="w-44" placeholder={t("memory.search")} value={q} onInput={(e) => setQ(e.currentTarget.value)} />}
          {grouped.length > 0 && !needle && (
            <Button size="sm" variant="ghost" onClick={toggleAll}>
              {allExpanded ? t("memory.collapseAll") : t("memory.expandAll")}
            </Button>
          )}
          <Button size="sm" onClick={() => openEditor(null)}>
            <PlusIcon />
            {t("memory.addNote")}
          </Button>
        </div>
      }
    >
      {list && list.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BrainIcon />
            </EmptyMedia>
            <EmptyTitle>{t("memory.emptyTitle")}</EmptyTitle>
            <EmptyDescription>{t("memory.emptyDesc")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid gap-2">
          {grouped.map(([kind, items]) => {
            const expanded = !!needle || openKinds.has(kind)
            return (
              <Panel key={kind}>
                <button
                  type="button"
                  onClick={() => toggleKind(kind)}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-muted/40"
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {expanded ? <ChevronDownIcon className="size-4 text-muted-foreground" /> : <ChevronRightIcon className="size-4 text-muted-foreground" />}
                    {t(`memory.kind.${kind}` as MessageKey)}
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>
                </button>
                {expanded && (
                  <div className="divide-y border-t">
                    {items.map((m) => {
                      const people = humanPeople(m)
                      const metaParts = [
                        m.aliases?.length ? `${t("memory.aliasesLabel")}${m.aliases.join("、")}` : "",
                        people.length ? `${t("memory.peopleLabel")}${people.join("、")}` : "",
                        relativeTime(m.modifiedAt),
                      ].filter(Boolean)
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => openEditor(m)}
                          className="block w-full px-4 py-3 text-left transition-colors hover:bg-muted/40"
                        >
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="truncate text-sm font-medium">{m.title || m.name}</span>
                            {m.when && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{m.when}</span>}
                          </div>
                          {m.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{m.description}</p>}
                          <p className="mt-1 text-[11px] text-muted-foreground/75">{metaParts.join(" · ")}</p>
                        </button>
                      )
                    })}
                  </div>
                )}
              </Panel>
            )
          })}
        </div>
      )}

      {list && list.length > 0 && grouped.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t("memory.noMatch")}</p>}
      {!isMobileApp && list && list.length > 0 && (
        <div>
          <Button variant="outline" size="sm" onClick={() => invoke(Events["app.open"], { path: MEMORY_DIR })}>
            <FolderOpenIcon />
            {t("memory.openFolder")}
          </Button>
        </div>
      )}

      {dialogKey > 0 && <MemoryDialog key={dialogKey} open={dialog} entry={editing} onClose={() => setDialog(false)} />}
    </Section>
  )
}
