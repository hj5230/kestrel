// Messages waiting for the current turn: one card like the approval and question cards, a row per message
// with what it will do (steer now, follow up after, paused) and its actions on hover.
import { Events, invoke } from "@/lib/application"
import { CornerDownRightIcon, ListEndIcon, PauseIcon, SendIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { DetailState } from "@/lib/application/state"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"

type Queued = DetailState["queued"][number]

export function QueueList({ sessionId, queued, running }: { sessionId: string; queued: Queued[]; running: boolean }) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card animate-in fade-in-0 slide-in-from-bottom-1 duration-200">
      <div className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
        <ListEndIcon className="size-3.5" />
        {t("chat.queue", { n: queued.length })}
      </div>
      <ul className="px-1 pb-1">
        {queued.map((q) => {
          const Icon = q.paused ? PauseIcon : q.mode === "steer" ? CornerDownRightIcon : ListEndIcon
          return (
            <li key={q.id} className="group/queued flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-muted/60 pointer-coarse:min-h-11">
              <Icon className={cn("size-3.5 shrink-0", q.paused ? "text-warning" : "text-muted-foreground")} />
              <span className="min-w-0 flex-1 truncate">{q.text}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{q.paused ? t("chat.queuePaused") : q.mode === "steer" ? t("chat.queuedSteer") : t("chat.queuedFollow")}</span>
              <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/queued:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
                {q.paused && !running && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("composer.send")}
                    onClick={() => invoke(Events["chat.sendQueued"], { sessionId, id: q.id }).catch((e) => toast.error(e.message))}
                  >
                    <SendIcon />
                  </Button>
                )}
                <Button variant="ghost" size="icon-xs" aria-label={t("common.remove")} onClick={() => invoke(Events["chat.cancelQueued"], { sessionId, id: q.id })}>
                  <XIcon />
                </Button>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
