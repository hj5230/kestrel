// Single routine row inside the Schedule inbox/management page.
import { Events, invoke } from "@/lib/application"
import { useState } from "preact/hooks"
import { ChevronDownIcon, ChevronRightIcon, ExternalLinkIcon, MessageSquareIcon, PencilIcon, PlayIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import type { RoutineInfo } from "@shared/protocol"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { formatCost, relativeTime } from "@/lib/format"
import { t } from "@/lib/i18n"
import { formatNextRun, formatSchedule, pausedLabel } from "./format"
import { RoutineRuns } from "./routine-runs"

export function RoutineRow({
  routine,
  onEdit,
}: {
  routine: RoutineInfo
  onEdit: (r: RoutineInfo) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [triggering, setTriggering] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const toggleEnabled = async (enabled: boolean) => {
    try {
      await invoke(Events["routines.update"], { id: routine.id, patch: { enabled } })
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const runNow = async () => {
    setTriggering(true)
    try {
      await invoke(Events["routines.runNow"], { id: routine.id })
      toast.success(t("memory.routineStarted"))
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setTriggering(false)
    }
  }

  const remove = async () => {
    try {
      await invoke(Events["routines.delete"], { id: routine.id })
      toast.success(t("schedule.deleted"))
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setConfirmDelete(false)
    }
  }

  const toggleExpand = () => {
    const next = !expanded
    setExpanded(next)
    if (next && routine.unread) void invoke(Events["routines.markRead"], { id: routine.id }).catch(() => {})
  }

  const openSession = () => {
    if (routine.unread) void invoke(Events["routines.markRead"], { id: routine.id }).catch(() => {})
    void invoke(Events["navigation.openSession"], routine.targetSessionId || routine.sessionId)
  }

  const last = routine.lastRun
  const nextLabel = routine.enabled && routine.nextRunAt ? formatNextRun(routine.nextRunAt) : ""

  return (
    <div>
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleExpand}
              className="inline-flex items-center gap-1.5 text-left text-sm font-medium hover:text-primary"
            >
              {expanded ? <ChevronDownIcon className="size-3.5 text-muted-foreground" /> : <ChevronRightIcon className="size-3.5 text-muted-foreground" />}
              {routine.unread && <span className="size-2 shrink-0 rounded-full bg-primary" />}
              <span className="truncate">{routine.name}</span>
            </button>
            {routine.system && (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                {t("schedule.systemBadge")}
              </Badge>
            )}
            {routine.targetSessionId && (
              <Badge variant="outline" className="h-4 gap-1 px-1.5 text-[10px] font-normal">
                <MessageSquareIcon className="size-2.5" />
                {t("schedule.inChatBadge")}
              </Badge>
            )}
            {routine.running && <Spinner className="size-3.5" />}
            {!routine.enabled && routine.pausedReason && (
              <Badge variant={routine.pausedReason === "consecutive_failures" ? "destructive" : "outline"} className="h-4 px-1.5 text-[10px] font-normal">
                {pausedLabel(routine.pausedReason)}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-5 text-xs text-muted-foreground">
            <span>{formatSchedule(routine.schedule)}</span>
            {nextLabel && <span>· {t("schedule.nextRun", { time: nextLabel })}</span>}
            {last && (
              <span>
                · {t("schedule.lastRun", { time: relativeTime(last.startedAt), status: last.status })}
                {last.usageCost > 0 ? ` · ${formatCost(last.usageCost)}` : ""}
              </span>
            )}
          </div>

          {last?.error && <p className="pl-5 text-xs text-destructive line-clamp-2">{last.error}</p>}
          {!last?.error && last?.outputSummary && (
            <p className="pl-5 text-xs text-muted-foreground/90 line-clamp-2">{last.outputSummary}</p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 pl-5 sm:pl-0">
          <Switch checked={routine.enabled} onCheckedChange={toggleEnabled} aria-label={routine.name} />
          <Button size="icon-sm" variant="ghost" disabled={!!routine.running || triggering} onClick={runNow} title={t("memory.routineRunNow")}>
            <PlayIcon className="size-3.5" />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={openSession} title={t("schedule.openSession")}>
            <ExternalLinkIcon className="size-3.5" />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={() => onEdit(routine)} title={t("common.edit")}>
            <PencilIcon className="size-3.5" />
          </Button>
          {!routine.system && (
            <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirmDelete(true)} title={t("common.delete")}>
              <Trash2Icon className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {expanded && <RoutineRuns routineId={routine.id} fallbackSessionId={routine.targetSessionId || routine.sessionId} />}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("schedule.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("schedule.deleteDesc", { name: routine.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>{t("common.delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
