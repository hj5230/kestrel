// One conversation: header, transcript (kept at the bottom while the agent writes) and the dock under it. The parts are in session/; this holds what is open and sends messages.
import { useEffect, useMemo, useState } from "preact/hooks"
import { toast } from "sonner"
import type { SessionInfo } from "@shared/protocol"
import { Spinner } from "@/components/ui/spinner"
import { ConfirmDeleteDialog, MergeDialog, RenameDialog } from "@/components/session-dialogs"
import { rpc, stageAttachments, type StagedFile } from "@/lib/api"
import { logger } from "@/lib/log"
import { detailSignal, enabledModels, findModel, loadDetail, settings } from "@/lib/store"
import { useStickToBottom } from "@/hooks/use-stick-to-bottom"
import { t } from "@/lib/i18n"
import { editInput } from "./composer/edit-input"
import type { Attachment } from "./composer"
import { userText } from "./messages"
import { Transcript } from "./transcript"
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

  useEffect(() => {
    loadDetail(sessionId).catch((e) => toast.error(e.message))
  }, [sessionId])

  const { ref, detached, jump, follow } = useStickToBottom([d?.messages.length, d?.streaming, d?.runningTools, d?.approvals.length, d?.questions.length, d?.compacting, d?.session.todos])

  const history = useMemo(
    () => (d?.messages ?? []).filter((m) => m.message.role === "user").map((m) => userText(m.message as any)).filter(Boolean),
    [d?.messages],
  )

  if (!d) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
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
    const imgs = images.map(({ data, mimeType }) => ({ type: "image", data, mimeType }))
    const uploaded = await stageAttachments(s.id, files)
    follow()
    if (editing) {
      await rpc("chat.edit", { sessionId: s.id, seq: editing.seq, text, images: imgs, files: uploaded })
      setEditing(current => current?.nonce === editing.nonce ? null : current)
      return
    }
    await rpc("chat.send", { sessionId: s.id, text, images: imgs, files: uploaded, mode })
    logger("chat").debug("message sent", { sessionId: s.id, chars: text.length, images: imgs.length, files: uploaded.length })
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
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div ref={ref} data-transcript-scroll className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
            <div className="mx-auto w-full max-w-3xl px-4 pt-5 pb-[max(4rem,calc(var(--app-height,100dvh)*0.2))] md:px-6 md:pt-8">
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
                  onRetry={() => rpc("chat.retry", { sessionId: s.id }).catch((e) => toast.error(e.message))}
                />
              )}
              <ForkList s={s} onMerge={(fork) => setMerging({ source: fork, target: s })} />
            </div>
          </div>
          <ChatDock d={d} vision={model ? model.vision : true} history={history} editing={editing} onCancelEdit={() => setEditing(null)} onSend={send} actions={actions} onJumpToLatest={detached ? jump : undefined} />
        </div>
      </div>
      <SubagentSheet id={subagent} onClose={() => setSubagent(null)} />
      <RenameDialog session={renaming} onClose={() => setRenaming(null)} />
      <ConfirmDeleteDialog session={deleting} onClose={() => setDeleting(null)} />
      <MergeDialog source={merging?.source ?? null} target={merging?.target} onClose={() => setMerging(null)} />
    </div>
  )
}
