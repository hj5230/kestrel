// Minimal create/edit dialog for scheduled routines: What + When + Notify, with collapsible Advanced options.
import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react"
import { toast } from "sonner"
import type { PermissionMode, RoutineInfo, RoutineSchedule } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ModelPicker } from "@/components/chat/pickers"
import { settings } from "@/lib/application/state"
import { t, type MessageKey } from "@/lib/i18n"
import { ScheduleFields } from "./schedule-fields"

const DEFAULT_SCHEDULE: RoutineSchedule = { mode: "daily", hour: 9, minute: 0 }

export function RoutineDialog({
  open,
  routine,
  onClose,
}: {
  open: boolean
  routine: RoutineInfo | null
  onClose: () => void
}) {
  const isSystem = !!routine?.system
  const [name, setName] = useState("")
  const [prompt, setPrompt] = useState("")
  const [schedule, setSchedule] = useState<RoutineSchedule>(DEFAULT_SCHEDULE)
  const [notify, setNotify] = useState(true)
  const [model, setModel] = useState("")
  const [cwd, setCwd] = useState("")
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("auto")
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(routine?.name ?? "")
    setPrompt(routine?.prompt ?? "")
    setSchedule(routine?.schedule ?? DEFAULT_SCHEDULE)
    setNotify(routine?.notify ?? true)
    setModel(routine?.model ?? "")
    setCwd(routine?.cwd ?? settings.value?.defaultCwd ?? "")
    setPermissionMode(routine?.permissionMode ?? "auto")
    setShowAdvanced(false)
  }, [open, routine?.id])

  const [providerId, modelId] = model.includes("::") ? model.split("::", 2) : ["", ""]

  const submit = async (e: Event) => {
    e.preventDefault()
    if (!name.trim() || (!isSystem && !prompt.trim())) return
    setSaving(true)
    try {
      if (routine) {
        await invoke(Events["routines.update"], {
          id: routine.id,
          patch: isSystem
            ? { name: name.trim(), schedule, notify, model }
            : { name: name.trim(), prompt: prompt.trim(), schedule, notify, model, cwd: cwd.trim(), permissionMode },
        })
        toast.success(t("schedule.updated"))
      } else {
        await invoke(Events["routines.create"], {
          name: name.trim(),
          prompt: prompt.trim(),
          schedule,
          notify,
          model,
          cwd: cwd.trim(),
          permissionMode,
        })
        toast.success(t("schedule.created"))
      }
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{routine ? t("schedule.editTitle") : t("schedule.newTitle")}</DialogTitle>
            <DialogDescription>{isSystem ? t("schedule.systemEditDesc") : t("schedule.dialogDesc")}</DialogDescription>
          </DialogHeader>

          <FieldGroup>
            <Field>
              <FieldLabel>{t("schedule.name")}</FieldLabel>
              <Input value={name} placeholder={t("schedule.namePlaceholder")} onInput={(e) => setName((e.target as HTMLInputElement).value)} required />
            </Field>

            {!isSystem && (
              <Field>
                <FieldLabel>{t("schedule.prompt")}</FieldLabel>
                <Textarea
                  value={prompt}
                  rows={4}
                  placeholder={t("schedule.promptPlaceholder")}
                  onInput={(e) => setPrompt((e.target as HTMLTextAreaElement).value)}
                  required
                />
              </Field>
            )}

            <ScheduleFields value={schedule} onChange={setSchedule} />

            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium">{t("schedule.notify")}</p>
                <p className="text-xs text-muted-foreground">{t("schedule.notifyDesc")}</p>
              </div>
              <Switch checked={notify} onCheckedChange={setNotify} />
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {showAdvanced ? <ChevronDownIcon className="size-3.5" /> : <ChevronRightIcon className="size-3.5" />}
              {t("schedule.advanced")}
            </button>

            {showAdvanced && (
              <div className="grid gap-3 rounded-lg border bg-muted/20 p-3">
                <Field>
                  <FieldLabel>{t("schedule.model")}</FieldLabel>
                  <ModelPicker
                    providerId={providerId}
                    modelId={modelId}
                    onChange={(p, m) => setModel(p && m ? `${p}::${m}` : "")}
                    field
                  />
                </Field>
                {!isSystem && (
                  <>
                    <Field>
                      <FieldLabel>{t("schedule.cwd")}</FieldLabel>
                      <Input value={cwd} placeholder="~/" className="font-mono text-xs" onInput={(e) => setCwd((e.target as HTMLInputElement).value)} />
                    </Field>
                    <Field>
                      <FieldLabel>{t("schedule.permission")}</FieldLabel>
                      <Select value={permissionMode} onValueChange={(v) => setPermissionMode(v as PermissionMode)}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(["manual", "auto", "bypass"] as const).map((m) => (
                            <SelectItem key={m} value={m}>
                              {t(`schedule.perm.${m}` as MessageKey)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  </>
                )}
              </div>
            )}
          </FieldGroup>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={saving || !name.trim() || (!isSystem && !prompt.trim())}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
