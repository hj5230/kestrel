// Messages waiting for the current turn: one card like the approval and question cards, a row per message
// with what it will do (interject, queued, paused) and its actions on hover.
import { Events, invoke } from "@/lib/application"
import { ArrowUpIcon, ArrowUpToLineIcon, ClockIcon, CornerDownRightIcon, ListEndIcon, PauseIcon, Undo2Icon } from "lucide-react"
import { toast } from "sonner"
import type { CancelledQueuedMessage } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { DetailState } from "@/lib/application/state"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"

type Queued = DetailState["queued"][number]

const ACTION_BTN = "text-muted-foreground hover:text-foreground"
const ACTION_ICON = "size-3.5 pointer-coarse:size-4"

export function QueueList({
  sessionId,
  queued,
  running,
  onRestore,
}: {
  sessionId: string
  queued: Queued[]
  running: boolean
  onRestore?: (cancelled: CancelledQueuedMessage) => void
}) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card animate-in fade-in-0 slide-in-from-bottom-1 duration-200">
      <div className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
        <ClockIcon className="size-3.5" />
        {t("chat.queue", { n: queued.length })}
      </div>
      <ul className="px-1 pb-1">
        {queued.map((q) => {
          const Icon = q.paused ? PauseIcon : q.mode === "steer" ? CornerDownRightIcon : ListEndIcon
          const preview = q.text || (q.imageCount ? t("common.image") : q.files?.[0]?.name ?? "")
          return (
            <li key={q.id} className="group/queued flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-muted/60 pointer-coarse:min-h-11">
              <Icon className={cn("size-3.5 shrink-0", q.paused ? "text-warning" : "text-muted-foreground")} />
              <span className="min-w-0 flex-1 truncate">{preview}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {q.paused ? t("chat.queuePaused") : q.mode === "steer" ? t("chat.queuedSteer") : t("chat.queuedFollow")}
              </span>
              <span className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover/queued:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
                {running && !q.paused && q.mode === "followUp" && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className={ACTION_BTN}
                        aria-label={t("chat.promoteToSteer")}
                        onClick={() => invoke(Events["chat.promoteQueued"], { sessionId, id: q.id }).catch((e) => toast.error(e.message))}
                      >
                        <CornerDownRightIcon className={ACTION_ICON} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("chat.promoteToSteer")}</TooltipContent>
                  </Tooltip>
                )}
                {running && !q.paused && q.mode === "steer" && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className={ACTION_BTN}
                        aria-label={t("chat.interruptNow")}
                        onClick={() => invoke(Events["chat.interruptQueued"], { sessionId, id: q.id }).catch((e) => toast.error(e.message))}
                      >
                        <ArrowUpToLineIcon className={ACTION_ICON} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("chat.interruptNow")}</TooltipContent>
                  </Tooltip>
                )}
                {q.paused && !running && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className={ACTION_BTN}
                        aria-label={t("composer.send")}
                        onClick={() => invoke(Events["chat.sendQueued"], { sessionId, id: q.id }).catch((e) => toast.error(e.message))}
                      >
                        <ArrowUpIcon className={ACTION_ICON} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("composer.send")}</TooltipContent>
                  </Tooltip>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className={ACTION_BTN}
                      aria-label={t("chat.removeToInput")}
                      onClick={() =>
                        invoke(Events["chat.cancelQueued"], { sessionId, id: q.id })
                          .then((res) => { if (res) onRestore?.(res) })
                          .catch((e) => toast.error(e.message))
                      }
                    >
                      <Undo2Icon className={ACTION_ICON} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("chat.removeToInput")}</TooltipContent>
                </Tooltip>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
