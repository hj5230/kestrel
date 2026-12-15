// One conversation: header, transcript (a sent prompt is held at the top while its reply grows below) and the dock under it. The parts are in session/; this holds what is open and sends messages.
import { Events, invoke } from "@/lib/application"
import { useEffect, useMemo, useRef, useState } from "preact/hooks"
import { toast } from "sonner"
import { RotateCcwIcon, TriangleAlertIcon } from "lucide-react"
import type { SessionInfo } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { ConfirmDeleteDialog, MergeDialog, RenameDialog } from "@/components/session-dialogs"
import { type StagedFile } from "@/lib/api"
import { connected, detailSignal, enabledModels, findModel, resyncEpoch, settings } from "@/lib/application/state"
import { useTurnScroll } from "@/hooks/use-turn-scroll"
import { t } from "@/lib/i18n"
import { editInput } from "./composer/edit-input"
import type { Attachment } from "./composer"
import { userText } from "./messages"
import { Transcript } from "./transcript"
import { SelectionToolbar } from "./selection-toolbar"
import { sessionActions } from "./session/actions"
import { ChatDock, type Editing } from "./session/dock"
import { ForkList } from "./session/forks"
import { ChatHeader } from "./session/header"
import { folderMenu, sessionMenu } from "./session/menus"
import { SubagentSheet } from "./session/panels"

export function ChatView({ sessionId }: { sessionId: string }) {
  const d = detailSignal(sessionId).value
  const [subagent, setSubagent] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [renaming, setRenaming] = useState<SessionInfo | null>(null)
  const [deleting, setDeleting] = useState<SessionInfo | null>(null)
  const [merging, setMerging] = useState<{ source: SessionInfo; target: SessionInfo | null } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadTick, setLoadTick] = useState(0)
  const isOnline = connected.value
  const epoch = resyncEpoch.value

  useEffect(() => {
    let alive = true
    setLoadError(null)
    invoke(Events["sessions.loadDetail"], sessionId).catch((e) => {
      if (!alive) return
      const msg = e?.message ?? String(e)
      if (detailSignal(sessionId).peek()) toast.error(msg)
      else setLoadError(msg)
    })
    return () => { alive = false }
  }, [sessionId, loadTick])

  useEffect(() => {
    if (d && loadError) setLoadError(null)
  }, [d, loadError])

  useEffect(() => {
    if (!d && loadError && isOnline) setLoadTick((n) => n + 1)
  }, [isOnline, epoch])

  const { ref, spacer, below, hold, jump } = useTurnScroll(sessionId, resyncEpoch.value)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const quoteRef = useRef<((text: string) => void) | null>(null)

  const history = useMemo(
    () => (d?.messages ?? []).filter((m) => m.message.role === "user").map((m) => userText(m.message as any)).filter(Boolean),
    [d?.messages],
  )

  if (!d) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        {loadError ? (
          <>
            <TriangleAlertIcon className="size-5 text-destructive" />
            <div className="max-w-sm text-xs text-muted-foreground">{loadError}</div>
            <Button variant="outline" size="sm" onClick={() => setLoadTick((n) => n + 1)}>
              <RotateCcwIcon />
              {t("common.retry")}
            </Button>
          </>
        ) : (
          <Spinner />
        )}
      </div>
    )
  }

  const s = d.session
  const running = s.status === "running" || s.status === "waiting"
  const model = findModel(s.providerId, s.modelId)
  const lastSeq = d.messages[d.messages.length - 1]?.seq ?? -1
  const actions = sessionActions(s, lastSeq)

  const send = async (text: string, images: Attachment[], files: StagedFile[], mode?: "followUp") => {
    if (!editing && !enabledModels.value.length) {
      toast.error(t("chat.addProviderFirst"))
      return false
    }
    hold()
    await invoke(Events["chat.sendDraft"], { sessionId: s.id, text, images, files, seq: editing?.seq, mode })
    if (editing) setEditing(current => current?.nonce === editing.nonce ? null : current)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ChatHeader
        s={s}
        model={model}
        compacting={d.compacting}
        onCompact={() => actions.compact()}
        onRename={() => setRenaming(s)}
        folderMenu={folderMenu(s, actions)}
        sessionMenu={sessionMenu(s, { running, lastSeq, actions, rename: () => setRenaming(s), remove: () => setDeleting(s), merge: (target) => setMerging({ source: s, target }) })}
      />

      <div className="flex min-h-0 flex-1">
        <div data-composer-pane className="relative flex min-w-0 flex-1 flex-col">
          <div ref={(el) => { scrollRef.current = el; ref(el) }} data-transcript-scroll className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
            <div className="mx-auto w-full max-w-(--transcript-width) px-4 pt-5 pb-[max(4rem,calc(var(--app-height,100dvh)*0.2))] md:px-6 md:pt-8">
              {d.messages.length === 0 && !d.streaming ? (
                <div className="py-16 text-center text-sm text-muted-foreground">{t("chat.empty")}</div>
              ) : (
                <Transcript
                  view={settings.value?.transcriptView ?? "compact"}
                  d={d}
                  onOpenSubagent={setSubagent}
                  onEdit={(seq, text) => {
                    const msg = d.messages.find(item => item.seq === seq)?.message
                    if (msg?.role === "user") setEditing(editInput(seq, text, msg, t("common.image"), Date.now()))
                  }}
                  onFork={actions.fork}
                  onRetry={() => {
                    hold()
                    invoke(Events["chat.retry"], { sessionId: s.id }).catch((e) => toast.error(e.message))
                  }}
                />
              )}
              <ForkList s={s} onMerge={(fork) => setMerging({ source: fork, target: s })} />
              <div ref={spacer} aria-hidden="true" />
            </div>
          </div>
          <SelectionToolbar containerRef={scrollRef} onQuote={(text) => quoteRef.current?.(text)} />
          <ChatDock d={d} vision={model ? model.vision : true} history={history} editing={editing} onCancelEdit={() => setEditing(null)} onSend={send} actions={actions} onJumpToLatest={below ? jump : undefined} quoteRef={quoteRef} />
        </div>
      </div>
      <SubagentSheet id={subagent} onClose={() => setSubagent(null)} />
      <RenameDialog session={renaming} onClose={() => setRenaming(null)} />
      <ConfirmDeleteDialog session={deleting} onClose={() => setDeleting(null)} />
      <MergeDialog source={merging?.source ?? null} target={merging?.target} onClose={() => setMerging(null)} />
    </div>
  )
}
