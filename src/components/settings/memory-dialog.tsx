// Viewing and editing one memory note with clean human-readable title, official kind, and metadata.
import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { ExternalLinkIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import type { MemoryEvidence, MemoryKind, MemorySummary } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Spinner } from "@/components/ui/spinner"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { t, type MessageKey } from "@/lib/i18n"
import { sessions } from "@/lib/application/state"

export const KINDS: MemoryKind[] = ["self", "person", "rule", "setting", "period", "event", "project", "knowledge", "journal"]
export const MEMORY_DIR = "~/.kestrel/memory"

const KIND_DIR: Record<MemoryKind, string> = {
  self: "self", person: "people", setting: "settings", period: "periods",
  event: "events", project: "projects", rule: "rules", knowledge: "knowledge", journal: "journal/day",
}

interface Draft {
  title: string
  name: string
  kind: MemoryKind
  when: string
  tagsText: string
  aliasesText: string
  description: string
  content: string
}

const EMPTY: Draft = { title: "", name: "", kind: "self", when: "", tagsText: "", aliasesText: "", description: "", content: "" }
const csv = (s: string) => s.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
const slugify = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 50) || `note-${Date.now().toString(36)}`

export function MemoryDialog({ open, entry, onClose }: { open: boolean; entry: MemorySummary | null; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(
    entry
      ? {
          title: entry.title || entry.name, name: entry.name, kind: entry.kind,
          when: entry.when ?? "", tagsText: (entry.tags ?? []).join(", "), aliasesText: (entry.aliases ?? []).join(", "),
          description: entry.description, content: "",
        }
      : EMPTY,
  )
  const [revision, setRevision] = useState(entry?.revision)
  const [evidence, setEvidence] = useState<MemoryEvidence[]>([])
  const [loading, setLoading] = useState(!!entry)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const isJournal = draft.kind === "journal"

  useEffect(() => {
    if (!entry) return
    invoke(Events["memory.get"], { id: entry.id })
      .then((m) => {
        set({
          title: m.title || m.name, name: m.name, kind: m.kind, when: m.when ?? "",
          tagsText: (m.tags ?? []).join(", "), aliasesText: (m.aliases ?? []).join(", "),
          description: m.description, content: m.content,
        })
        setRevision(m.revision)
        setEvidence(m.evidence)
      })
      .catch((e) => (toast.error(e.message), onClose()))
      .finally(() => setLoading(false))
  }, [])

  const save = async (e: Event) => {
    e.preventDefault()
    if (isJournal) return
    setSaving(true)
    try {
      await invoke(Events["memory.save"], {
        input: {
          topic: KIND_DIR[draft.kind],
          name: entry ? draft.name : slugify(draft.title),
          title: draft.title.trim(),
          kind: draft.kind,
          type: draft.kind,
          description: draft.description,
          content: draft.content,
          tags: csv(draft.tagsText),
          aliases: csv(draft.aliasesText),
          ...(draft.when.trim() ? { when: draft.when.trim() } : {}),
        },
        from: entry?.id,
        revision,
      })
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!entry || isJournal) return
    try {
      await invoke(Events["memory.delete"], { id: entry.id })
      toast.success(t("memory.deleted"))
      setConfirmDelete(false)
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const session = entry?.source ? sessions.value.find((s) => s.id === entry.source) : undefined

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <form onSubmit={save} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{entry ? t("memory.edit") : t("memory.add")}</DialogTitle>
              <DialogDescription>{entry ? entry.locator : t("memory.dialogDesc")}</DialogDescription>
            </DialogHeader>
            <FieldGroup className="gap-3">
              <Field>
                <FieldLabel>{t("memory.titleField")}</FieldLabel>
                <Input value={draft.title} maxLength={80} disabled={isJournal} onInput={(e) => set({ title: e.currentTarget.value })} required />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>{t("memory.type")}</FieldLabel>
                  <Select value={draft.kind} disabled={isJournal} onValueChange={(v) => set({ kind: v as MemoryKind })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {KINDS.filter((k) => k !== "journal" || isJournal).map((k) => (
                        <SelectItem key={k} value={k}>{t(`memory.kind.${k}` as MessageKey)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>{t("memory.whenField")}</FieldLabel>
                  <Input value={draft.when} disabled={isJournal} onInput={(e) => set({ when: e.currentTarget.value })} placeholder="2026-12 / 2024..2025" />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>{t("memory.aliasesField")}</FieldLabel>
                  <Input value={draft.aliasesText} disabled={isJournal} onInput={(e) => set({ aliasesText: e.currentTarget.value })} />
                </Field>
                <Field>
                  <FieldLabel>{t("memory.tagsField")}</FieldLabel>
                  <Input value={draft.tagsText} disabled={isJournal} onInput={(e) => set({ tagsText: e.currentTarget.value })} placeholder="person:张三, topic:work" />
                </Field>
              </div>
              <Field>
                <FieldLabel>{t("memory.description")}</FieldLabel>
                <Input value={draft.description} maxLength={200} disabled={isJournal} onInput={(e) => set({ description: e.currentTarget.value })} required />
              </Field>
              <Field>
                <FieldLabel>{t("memory.content")}</FieldLabel>
                <Textarea rows={7} value={draft.content} disabled={loading || isJournal} onInput={(e) => set({ content: e.currentTarget.value })} required />
              </Field>
              {evidence.length > 0 && (
                <div className="grid gap-1.5">
                  <p className="text-xs font-medium text-muted-foreground">{t("memory.evidence")}</p>
                  {evidence.slice(-3).map((e) => <blockquote key={`${e.sessionId}:${e.seq}:${e.quote}`} className="border-l-2 pl-3 text-xs break-words">{e.quote}</blockquote>)}
                </div>
              )}
              {session && (
                <Button type="button" variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={() => { invoke(Events["navigation.go"], { name: "chat", sessionId: session.id }); onClose() }}>
                  <ExternalLinkIcon />{t("memory.fromSession", { title: session.title || t("common.untitled") })}
                </Button>
              )}
            </FieldGroup>
            <DialogFooter className="sm:justify-between">
              {entry && !isJournal ? (
                <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>
                  <Trash2Icon />{t("common.delete")}
                </Button>
              ) : <span />}
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
                {!isJournal && <Button type="submit" disabled={saving || loading}>{saving && <Spinner />}{t("common.save")}</Button>}
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("memory.deleteTitle", { id: entry?.title || entry?.locator || "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("memory.deleteBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={remove}>{t("common.delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
