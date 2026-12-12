// A merge belongs to the sidecar, not the dialog. Driven by server-pushed `merge_jobs_updated`
// events (no 1.5s polling loop that would spam mobile connections when offline or idle).
import { Events, invoke } from "@/lib/application"
import { useEffect, useRef } from "preact/hooks"
import { GitMergeIcon } from "lucide-react"
import { toast } from "sonner"
import { connected, mergeJobs, sessions } from "@/lib/application/state"
import { t } from "@/lib/i18n"
import { Button } from "@/components/ui/button"

export function MergeStatus({ sessionId }: { sessionId: string }) {
  const known = useRef(new Map<string, string>())

  useEffect(() => {
    known.current.clear()
    if (connected.value) void invoke(Events["sessions.refreshMergeJobs"]).catch(() => {})
  }, [sessionId])

  const all = mergeJobs.value
  const relevant = all.filter((j) => j.sourceId === sessionId || j.targetId === sessionId)

  useEffect(() => {
    for (const j of relevant) {
      const before = known.current.get(j.id)
      if (before && before !== j.state && j.state === "succeeded") {
        toast.success(t("merge.finished"))
        void Promise.all([invoke(Events["sessions.refresh"]), invoke(Events["sessions.loadDetail"], sessionId)]).catch(() => {})
      }
      known.current.set(j.id, j.state)
    }
  }, [all, sessionId])

  const visible = relevant.filter((j) => j.state !== "succeeded")
  if (!visible.length) return null
  return (
    <div className="grid gap-2">
      {visible.map((j) => {
        const outgoing = j.sourceId === sessionId
        const otherId = outgoing ? j.targetId : j.sourceId
        const other = sessions.value.find((s) => s.id === otherId)
        const name = t(outgoing ? "merge.intoTitle" : "merge.fromTitle", { title: other?.title || t("common.untitled") })
        return (
          <div key={j.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs text-muted-foreground">
            <GitMergeIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1" title={j.error ?? undefined}>
              {t(j.state === "failed" ? "merge.failed" : j.state === "ready" ? "merge.ready" : j.state === "queued" ? "merge.queued" : "merge.running")}
              {" · "}
              {other ? <button type="button" className="underline-offset-2 hover:text-foreground hover:underline" onClick={() => invoke(Events["navigation.openSession"], otherId)}>{name}</button> : name}
              {j.error && <span className="mt-1 block break-words text-destructive">{j.error}</span>}
            </span>
            {j.state === "failed" && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => invoke(Events["sessions.merge"], { id: j.sourceId, into: j.targetId }).catch((e) => toast.error(e.message))}
              >
                {t("merge.retry")}
              </Button>
            )}
          </div>
        )
      })}
    </div>
  )
}
