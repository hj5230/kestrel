// Expandable recent-runs list for a single routine inside the Schedule page.
import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { ExternalLinkIcon } from "lucide-react"
import type { RoutineRunInfo } from "@shared/protocol"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { routinesRev } from "@/lib/application/state"
import { formatCost, relativeTime } from "@/lib/format"
import { t } from "@/lib/i18n"

function formatDuration(ms: number | null): string {
  if (ms === null || ms < 0) return ""
  if (ms < 1000) return `${ms}ms`
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec}s`
  return `${Math.floor(sec / 60)}m ${sec % 60}s`
}

export function RoutineRuns({ routineId, fallbackSessionId }: { routineId: string; fallbackSessionId: string }) {
  const [runs, setRuns] = useState<RoutineRunInfo[] | null>(null)

  useEffect(() => {
    invoke(Events["routines.runs"], { id: routineId, limit: 20 })
      .then(setRuns)
      .catch(() => setRuns([]))
  }, [routineId, routinesRev.value])

  if (!runs) {
    return (
      <div className="grid gap-2 border-t bg-muted/20 px-4 py-3">
        <Skeleton className="h-8 rounded-md" />
        <Skeleton className="h-8 rounded-md" />
      </div>
    )
  }

  if (!runs.length) {
    return <div className="border-t bg-muted/20 px-4 py-3 text-xs text-muted-foreground">{t("schedule.noRuns")}</div>
  }

  return (
    <div className="divide-y border-t bg-muted/20">
      {runs.map((run) => {
        const sid = run.sessionId || fallbackSessionId
        const variant = run.status === "failed" ? "destructive" : "outline"
        return (
          <div key={run.id} className="flex items-start gap-3 px-4 py-2.5 text-xs">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {run.unread && <span className="size-1.5 rounded-full bg-primary" />}
                <Badge variant={variant} className="h-4 px-1.5 text-[10px] font-normal">
                  {run.status}
                </Badge>
                <span className="text-muted-foreground">{relativeTime(run.startedAt)}</span>
                <span className="text-muted-foreground/70">· {run.trigger}</span>
                {run.durationMs !== null && <span className="text-muted-foreground/70">· {formatDuration(run.durationMs)}</span>}
                {run.usageCost > 0 && <span className="text-muted-foreground/70">· {formatCost(run.usageCost)}</span>}
                {run.skippedReason && <span className="text-muted-foreground/70">({run.skippedReason})</span>}
              </div>
              {run.error && <p className="text-destructive break-words">{run.error}</p>}
              {run.outputSummary && <p className="line-clamp-3 text-muted-foreground break-words">{run.outputSummary}</p>}
            </div>
            <Button
              size="icon-sm"
              variant="ghost"
              className="shrink-0 text-muted-foreground"
              onClick={() => invoke(Events["navigation.openSession"], sid)}
              title={t("schedule.openSession")}
            >
              <ExternalLinkIcon className="size-3.5" />
            </Button>
          </div>
        )
      })}
    </div>
  )
}
