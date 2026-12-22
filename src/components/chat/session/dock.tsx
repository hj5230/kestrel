// Everything under the transcript: approvals waiting for the user, queued messages, the edit banner and the composer.
import type { RefObject } from "preact"
import { useRef } from "preact/hooks"
import { Events, invoke } from "@/lib/application"
import { ArrowDownIcon, PencilIcon } from "lucide-react"
import type { CancelledQueuedMessage, PermissionMode, ThinkingLevel } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { type StagedFile } from "@/lib/api"
import { shortPath } from "@/lib/format"
import { appInfo, draftKeyForHost, settings, type DetailState } from "@/lib/application/state"
import { t } from "@/lib/i18n"
import type { EditInput } from "../composer/edit-input"
import { ApprovalCard } from "../approval-card"
import { Composer, type Attachment } from "../composer"
import { ModelControl, PermissionPicker } from "../pickers"
import type { SessionActions } from "./actions"
import { MergeStatus } from "./merge-status"
import { QueueList } from "./queue-list"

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
  quoteRef,
}: {
  d: DetailState
  vision: boolean
  history: string[]
  editing: Editing | null
  onCancelEdit: () => void
  onSend: (text: string, images: Attachment[], files: StagedFile[], mode?: "steer" | "followUp") => Promise<boolean | void>
  actions: SessionActions
  onJumpToLatest?: () => void
  quoteRef?: RefObject<((text: string) => void) | null>
}) {
  const s = d.session
  const running = s.status === "running" || s.status === "waiting"
  const emptySession = d.messages.length === 0 && s.messageCount === 0
  const savedSuggestions = d.suggestions?.length ? d.suggestions : s.suggestions
  const restoreRef = useRef<((msg: CancelledQueuedMessage) => void) | null>(null)
  const composer = (initial: Editing | null) => (
    <Composer
      cwd={s.cwd}
      running={running}
      draftKey={initial ? undefined : draftKeyForHost(s.id)}
      vision={vision}
      history={history}
      placeholder={!initial && emptySession ? t("home.placeholder") : undefined}
      suggestions={initial || emptySession || running || d.queued.length > 0 || settings.value?.suggestionsBeta === false ? undefined : savedSuggestions}
      autoFocus
      initial={initial}
      quoteRef={initial ? quoteRef : editing ? undefined : quoteRef}
      restoreRef={initial ? undefined : restoreRef}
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
    <div data-keyboard-dock className="relative mx-auto w-full max-w-[calc(var(--transcript-width)_+_2_*_var(--scrollbar-w,0px))] shrink-0 px-[calc(1rem_+_var(--scrollbar-w,0px))] md:px-[calc(1.5rem_+_var(--scrollbar-w,0px))] pb-[max(0px,calc(var(--safe-bottom)-1.25rem))] md:px-6">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-full h-8 bg-linear-to-t from-background to-transparent" />
      {onJumpToLatest && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("chat.jumpToLatest")}
          onClick={onJumpToLatest}
          className="absolute bottom-full left-1/2 z-10 mb-6 -translate-x-1/2 rounded-full border-0 bg-[oklch(0.92_0_0/0.58)] text-muted-foreground shadow-[0_4px_16px_rgb(0_0_0/0.12)] backdrop-blur-xl backdrop-saturate-150 hover:bg-[oklch(0.89_0_0/0.72)] hover:text-foreground dark:bg-[oklch(0.32_0_0/0.48)] dark:shadow-[0_6px_20px_rgb(0_0_0/0.4)] dark:hover:bg-[oklch(0.36_0_0/0.6)]"
        >
          <ArrowDownIcon />
        </Button>
      )}
      <div className="flex flex-col gap-2">
        <MergeStatus sessionId={s.id} />
        {d.approvals.map((a) => (
          <ApprovalCard key={a.id} req={a} />
        ))}
        {d.queued.length > 0 && (
          <QueueList
            sessionId={s.id}
            queued={d.queued}
            running={running}
            onRestore={(msg) => {
              if (editing) onCancelEdit()
              restoreRef.current?.(msg)
            }}
          />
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
