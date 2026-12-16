// Render transcript rows, keeping status distinct from assistant output and controls.
import { useMemo } from "preact/hooks"
import type { AskDetails, AssistantMsg, ToolResultMsg, TranscriptView, VisualDetails } from "@shared/protocol"
import { Spinner } from "@/components/ui/spinner"
import { Markdown } from "./markdown"
import { InlinePlan, placePlans } from "./inline-plan"
import { AssistantMeta, CompactionDivider, ErrorCard, MergeNote, UserMessage } from "./messages"
import { ReplySources } from "./reply-sources"
import { QuestionCard, QuestionSummary } from "./question-card"
import { VisualCard } from "./visual-card"
import { collectAllowedImageUrls, collectTurnMedia } from "./web-media"
import { t, type MessageKey } from "@/lib/i18n"
import { settings, type DetailState } from "@/lib/application/state"
import { cn } from "@/lib/utils"
import { StepView, ProcessGroup } from "./process-group"
import { FlipLabel } from "./flip-label"
import { buildItems, isDisplayRow, toRows, type Runtime, type Row } from "./transcript-rows"
import { useRowWindow } from "./use-row-window"
import { ImageSessionContext } from "./use-image-src"

/** The gap between turns: wide enough for the hover actions drawn under a prompt or a reply (26px). */
const TURN = "mt-7"
const rowMeta = (r: Row) => ("meta" in r ? r.meta : undefined)
const endsTurn = (r: Row) => r.k === "user" || r.k === "compaction" || r.k === "meta" || !!rowMeta(r)

function spacing(row: Row, prev: Row | undefined) {
  if (!prev) return ""
  if (row.k === "user" || row.k === "compaction" || endsTurn(prev)) return TURN
  if (row.k === "meta") return "mt-1"
  if (row.k === "ask" || prev.k === "ask" || row.k === "visual" || prev.k === "visual") return "mt-3"
  if (row.k === "text" || prev.k === "text") return "mt-3"
  return "mt-1"
}

export function Transcript({
  d,
  view,
  readOnly,
  onOpenSubagent,
  onEdit,
  onFork,
  onRetry,
}: {
  d: DetailState
  view: TranscriptView
  readOnly?: boolean
  onOpenSubagent?: (id: string) => void
  onEdit?: (seq: number, text: string) => void
  onFork?: (seq: number) => void
  onRetry?: () => void
}) {
  const results = useMemo(() => {
    const map = new Map<string, ToolResultMsg>()
    for (const s of d.messages) if (s.message.role === "toolResult") map.set(s.message.toolCallId, s.message)
    return map
  }, [d.messages])
  const webMedia = settings.value?.richWebMedia ?? true
  const allowedImages = useMemo(() => (webMedia ? collectAllowedImageUrls(d.messages) : undefined), [d.messages, webMedia])
  const turnMedia = useMemo(() => (webMedia ? collectTurnMedia(d.messages) : null), [d.messages, webMedia])
  const running = d.session.status === "running" || d.session.status === "waiting"
  const rt: Runtime = { results, running: d.runningTools, runActive: running }
  const rows = useMemo(() => toRows(buildItems(d), view), [d.messages, d.streaming, d.compactions, running, view])
  const lastRow = rows[rows.length - 1]
  const last = d.messages[d.messages.length - 1]
  const lastAssistantError = !running && last?.message.role === "assistant" && last.message.stopReason === "error" ? (last.message as AssistantMsg) : null
  const configError = !running && d.session.status === "error" && !lastAssistantError && d.session.lastError
  // Before anything of the reply is visible the row says what is actually happening, not "Thinking".
  const pending = running && !!d.phase && d.approvals.length === 0 && d.questions.length === 0
  const busy = pending || (running && (!lastRow || lastRow.k === "user" || lastRow.k === "compaction") && d.approvals.length === 0 && d.questions.length === 0)
  const waiting = d.approvals.length > 0 || d.questions.length > 0
  const phase = d.compacting ? t("chat.compacting") : busy ? t(`phase.${d.phase ?? "preparing"}` as MessageKey) : undefined
  // A trailing process group owns the status while the next request starts. Streaming text already
  // shows progress itself; neither needs a second line appearing and disappearing underneath it.
  const inlinePhase = lastRow?.k === "group" ? phase : undefined
  const standalonePhase = lastRow?.k !== "group" && !(lastRow?.k === "text" && lastRow.streaming) ? phase : undefined

  const plans = useMemo(() => placePlans(rows), [rows])
  const visibleRows = useMemo(() => rows.filter(isDisplayRow).filter((row) => {
    if (row.k === "plan") return plans.history.has(row.key)
    if (row.k === "group" && view === "answer") return row === lastRow && (running || !!inlinePhase)
    return true
  }), [rows, plans, view, lastRow, running, inlinePhase])
  const win = useRowWindow(visibleRows.length)
  const rendered: preact.JSX.Element[] = []
  visibleRows.forEach((row, i) => {
    if (i < win.start) return
    const cls = spacing(row, visibleRows[i - 1])
    let el: preact.JSX.Element | null = null
    switch (row.k) {
      case "user":
        el = row.stored.message.role === "user" && row.stored.message.merge ? (
          <MergeNote merge={row.stored.message.merge} />
        ) : (
          <UserMessage
            stored={row.stored}
            canEdit={!readOnly && !running}
            onEdit={(seq, text) => onEdit?.(seq, text)}
            onFork={(seq) => onFork?.(seq)}
          />
        )
        break
      case "compaction":
        el = <CompactionDivider c={row.c} />
        break
      case "text": {
        const media = row.meta ? turnMedia?.get(row.meta.seq) : undefined
        el = row.meta ? (
          <div className="group/assistant min-w-0">
            <div data-quotable className="min-w-0">
              <Markdown text={row.text} streaming={row.streaming} pace={row.pace} allowedImages={allowedImages} />
            </div>
            {media && <ReplySources sources={media.sources} images={media.images} />}
            <AssistantMeta meta={row.meta} hover onFork={readOnly ? undefined : onFork} />
          </div>
        ) : (
          <div data-quotable className="min-w-0">
            <Markdown text={row.text} streaming={row.streaming} pace={row.pace} allowedImages={allowedImages} />
          </div>
        )
        break
      }
      case "meta": {
        const media = turnMedia?.get(row.meta.seq)
        el = (
          <div className="group/assistant">
            {media && <ReplySources sources={media.sources} images={media.images} />}
            <AssistantMeta meta={row.meta} hover onFork={readOnly ? undefined : onFork} />
          </div>
        )
        break
      }
      case "ask": {
        const pending = d.questions.find((q) => q.toolCallId === row.block.id)
        const result = results.get(row.block.id)
        if (pending) el = <QuestionCard req={pending} readOnly={readOnly} />
        // A call that failed before asking (e.g. it arrived without arguments) has a result with no questions.
        else if (Array.isArray((result?.details as AskDetails | undefined)?.questions)) el = <QuestionSummary details={result!.details as AskDetails} />
        // Still streaming the call, or it failed before asking: the process row shows those states.
        else el = <ProcessGroup steps={[{ k: "tool", key: row.key, block: row.block, msg: d.streaming ?? ({} as AssistantMsg), streaming: !result }]} rt={rt} waiting={false} expandable={view !== "answer"} />
        break
      }
      case "visual": {
        const result = results.get(row.block.id)
        const error = result?.isError ? result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n") : undefined
        el = <VisualCard block={row.block} details={result?.isError ? undefined : (result?.details as VisualDetails | undefined)} error={error} streaming={!result && row.streaming} />
        break
      }
      // One plan per turn: a finished turn's last update stays here, folded; the current one is at the end.
      case "plan": {
        const past = plans.history.get(row.key)
        if (past) el = <InlinePlan todos={row.block.arguments?.todos} live={false} stopped={past.stopped} />
        break
      }
      case "group": {
        const groupActive = row === lastRow && running
        const rowPhase = row === lastRow ? inlinePhase : undefined
        if (view === "answer") {
          el = <ProcessGroup steps={row.steps} rt={rt} waiting={waiting} phase={rowPhase} expandable={false} />
        } else if (view === "compact" || rowPhase) {
          el = <ProcessGroup steps={row.steps} rt={rt} waiting={groupActive && waiting} phase={rowPhase} expandable onOpenSubagent={onOpenSubagent} />
        } else {
          el = <StepView step={row.steps[0]} rt={rt} expand={view === "verbose"} onOpenSubagent={onOpenSubagent} />
        }
        break
      }
    }
    if (el) {
      const attachedMeta = row.k !== "text" && row.k !== "meta" ? rowMeta(row) : undefined
      const media = attachedMeta ? turnMedia?.get(attachedMeta.seq) : undefined
      const body = attachedMeta ? (
        <div className="group/assistant">
          {el}
          {media && <ReplySources sources={media.sources} images={media.images} />}
          <AssistantMeta meta={attachedMeta} hover onFork={readOnly ? undefined : onFork} />
        </div>
      ) : (
        el
      )
      rendered.push(
        <div key={`${view}:${row.key}`} data-prompt={row.k === "user" ? "" : undefined} className={cn("min-w-0", cls, (row.k === "text" || row.k === "meta" || !!attachedMeta) && "relative")}>
          {body}
        </div>,
      )
    }
  })

  // Rows after the transcript follow the same rhythm: a turn boundary after the prompt, a block gap otherwise.
  const lastVisible = visibleRows[visibleRows.length - 1]
  const tail = !rendered.length || !lastVisible ? "" : endsTurn(lastVisible) ? TURN : "mt-3"

  return (
    <ImageSessionContext.Provider value={d.session.id}>
    <div className="flex min-w-0 flex-col">
      {win.sentinel}
      {rendered}
      {d.questions.filter((q) => !rows.some((r) => r.k === "ask" && r.block.id === q.toolCallId)).map((q) => (
        <div key={q.id} className={tail}><QuestionCard req={q} readOnly={readOnly} /></div>
      ))}
      {plans.current && (
        <div className={tail}>
          <InlinePlan todos={plans.current.row.block.arguments?.todos} live={running} stopped={plans.current.stopped} />
        </div>
      )}
      {standalonePhase && (
        <div className={cn("flex min-w-0 items-center gap-2 py-1 text-[13px] pointer-coarse:text-sm text-muted-foreground pointer-coarse:min-h-10", tail)}>
          <Spinner className="size-3.5 shrink-0" />
          <FlipLabel text={standalonePhase} className="text-shimmer" />
        </div>
      )}
      {lastAssistantError && (
        <div className={tail}>
          <ErrorCard message={lastAssistantError.errorMessage ?? t("common.unknownError")} onRetry={readOnly ? undefined : onRetry} />
        </div>
      )}
      {configError && (
        <div className={tail}>
          <ErrorCard message={d.session.lastError!} onRetry={readOnly || d.messages.length === 0 ? undefined : onRetry} />
        </div>
      )}
    </div>
    </ImageSessionContext.Provider>
  )
}
