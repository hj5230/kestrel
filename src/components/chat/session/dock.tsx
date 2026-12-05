// Everything under the transcript: approvals waiting for the user, queued messages, the edit banner and the composer.
import { Events, invoke } from "@/lib/application"
import { ArrowDownIcon, PencilIcon, XIcon } from "lucide-react"
import type { PermissionMode, ThinkingLevel } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { type StagedFile } from "@/lib/api"
import { shortPath } from "@/lib/format"
import { appInfo, draftKeyForHost, type DetailState } from "@/lib/application/state"
import { t } from "@/lib/i18n"
import { toast } from "sonner"
import type { EditInput } from "../composer/edit-input"
import { ApprovalCard } from "../approval-card"
import { Composer, type Attachment } from "../composer"
import { ModelControl, PermissionPicker } from "../pickers"
import type { SessionActions } from "./actions"
import { MergeStatus } from "./merge-status"

export type Editing = EditInput

export function ChatDock({
  d,
  vision,
  history,
  editing,
  onCancelEdit,
  onSend,
  actions,
  onJumpToLatest,
}: {
  d: DetailState
  vision: boolean
  history: string[]
  editing: Editing | null
  onCancelEdit: () => void
  onSend: (text: string, images: Attachment[], files: StagedFile[], mode?: "followUp") => Promise<boolean | void>
  actions: SessionActions
  onJumpToLatest?: () => void
}) {
  const s = d.session
  const running = s.status === "running" || s.status === "waiting"
  const composer = (initial: Editing | null) => (
    <Composer
      cwd={s.cwd}
      running={running}
      draftKey={initial ? undefined : draftKeyForHost(s.id)}
      vision={vision}
      history={history}
      autoFocus
      initial={initial}
      key={initial?.nonce ?? "draft"}
      onSubmit={onSend}
      onAbort={() => invoke(Events["chat.abort"], { sessionId: s.id })}
      onBuiltin={initial ? undefined : actions.builtin}
      folder={s.messageCount === 0 ? { value: shortPath(s.cwd, appInfo.value?.home), onChange: (cwd) => actions.update({ cwd }) } : undefined}
      toolbarStart={<PermissionPicker value={s.permissionMode} onChange={(v: PermissionMode) => actions.update({ permissionMode: v })} />}
      toolbarEnd={
        <ModelControl
          providerId={s.providerId}
          modelId={s.modelId}
          onChange={(providerId, modelId) => actions.update({ providerId, modelId })}
          thinking={s.thinking}
          onThinking={(v: ThinkingLevel) => actions.update({ thinking: v })}
        />
      }
    />
  )
  return (
    <div data-keyboard-dock className="relative mx-auto w-full max-w-[calc(48rem_+_2_*_var(--scrollbar-w,0px))] shrink-0 px-[calc(1rem_+_var(--scrollbar-w,0px))] md:px-[calc(1.5rem_+_var(--scrollbar-w,0px))] pb-[max(0px,calc(var(--safe-bottom)-1.25rem))] md:px-6">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-full h-8 bg-linear-to-t from-background to-transparent" />
      {onJumpToLatest && (
        <Button type="button" variant="secondary" size="icon" aria-label={t("chat.jumpToLatest")} onClick={onJumpToLatest} className="absolute bottom-full left-1/2 z-10 mb-6 -translate-x-1/2 rounded-full border-border text-muted-foreground shadow-sm hover:text-foreground">
          <ArrowDownIcon />
        </Button>
      )}
      <div className="flex flex-col gap-2">
        <MergeStatus sessionId={s.id} />
        {d.approvals.map((a) => (
          <ApprovalCard key={a.id} req={a} />
        ))}
        {d.queued.length > 0 && (
          <div className="flex flex-col gap-1">
            {d.queued.map((q) => (
              <div key={q.id} className="flex items-center gap-2 rounded-lg border border-dashed bg-muted/40 px-3 py-1.5 text-xs">
                <span className="shrink-0 text-muted-foreground">{q.paused ? t("chat.queuePaused") : q.mode === "steer" ? t("chat.queuedSteer") : t("chat.queuedFollow")}</span>
                <span className="min-w-0 flex-1 truncate">{q.text}</span>
                {q.paused && !running && (
                  <Button variant="ghost" size="xs" onClick={() => invoke(Events["chat.sendQueued"], { sessionId: s.id, id: q.id }).catch(e => toast.error(e.message))}>
                    {t("composer.send")}
                  </Button>
                )}
                <button
                  type="button"
                  aria-label={t("common.remove")}
                  className="text-muted-foreground hover:text-foreground pointer-coarse:-m-2 pointer-coarse:p-2"
                  onClick={() => invoke(Events["chat.cancelQueued"], { sessionId: s.id, id: q.id })}
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {editing && (
          <div className="flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-1.5 text-xs text-primary">
            <PencilIcon className="size-3.5" />
            {t("chat.editing")}
            <button type="button" className="ml-auto hover:underline pointer-coarse:-my-2 pointer-coarse:py-2" onClick={onCancelEdit}>
              {t("common.cancel")}
            </button>
          </div>
        )}
        <div hidden={!!editing}>{composer(null)}</div>
        {editing && composer(editing)}
      </div>
    </div>
  )
}
