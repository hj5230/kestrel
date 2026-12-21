// What an expanded tool call shows: output, diffs, todo lists, and a subagent's progress.
import { useState } from "preact/hooks"
import { BotIcon, ChevronRightIcon, CircleDashedIcon, CircleIcon, CircleCheckIcon, ExternalLinkIcon } from "lucide-react"
import type { BashDetails, EditDetails, ImageBlock, SubagentDetails, Todo, ToolCallBlock, ToolResultMsg } from "@shared/protocol"
import { Spinner } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"
import { DiffView, simpleDiff } from "./diff-view"
import { openImagePreview } from "@/lib/file-preview"
import { formatDuration } from "@/lib/format"
import { highlight, languageFromPath } from "@/lib/markdown"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { ICONS, resultText, type ToolState } from "./tool-meta"
import { Sources } from "./sources"
import { useImageSrc } from "./use-image-src"

/** `live` is false once the turn that wrote the list is over: nothing is in progress any more. */
export function TodoList({ todos, live = true }: { todos: Todo[]; live?: boolean }) {
  return (
    <ul className="grid gap-1 py-1">
      {todos.map((t, i) => (
        <li key={i} className={cn("flex items-start gap-2 text-[13px]", t.status === "pending" && "opacity-60")}>
          {t.status === "completed" ? (
            <CircleCheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" />
          ) : t.status === "in_progress" ? (
            live ? <Spinner shape="dashed" seconds={3} className="mt-0.5 size-3.5 text-primary" /> : <CircleDashedIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <CircleIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />
          )}
          <span className={cn(t.status === "completed" && "text-muted-foreground line-through decoration-muted-foreground/40", live && t.status === "in_progress" && "font-medium")}>
            {live && t.status === "in_progress" && t.activeForm ? t.activeForm : t.content}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function OutputBlock({ text, className, language }: { text: string; className?: string; language?: string }) {
  if (!text) return <div className="px-3 py-2 text-xs text-muted-foreground">{t("tool.noOutput")}</div>
  return (
    <pre className={cn("max-h-80 overflow-auto px-3 py-2 font-mono text-[12px] leading-[1.55] whitespace-pre-wrap break-all", className)}>
      {language ? <code className="hljs" dangerouslySetInnerHTML={{ __html: highlight(text, language) }} /> : text}
    </pre>
  )
}

export function stripLineNumbers(t: string) {
  return t
    .split("\n")
    .map((l) => l.replace(/^\s*\d+\t/, ""))
    .join("\n")
}

function ToolImage({ block, toolCallId, index }: { block: ImageBlock; toolCallId: string; index: number }) {
  const src = useImageSrc(block, { toolCallId, index })
  if (!src) return <div className="m-2 h-40 rounded-md bg-muted/40" />
  return (
    <button
      type="button"
      onClick={(e) => openImagePreview(src, undefined, e.currentTarget)}
      className="m-2 block cursor-zoom-in overflow-hidden rounded-md transition-opacity hover:opacity-90"
    >
      <img src={src} className="max-h-96 rounded-md" />
    </button>
  )
}

export function Body({ call, result, partial, state }: { call: ToolCallBlock; result?: ToolResultMsg; partial?: any; state: ToolState }) {
  const a = call.arguments ?? {}
  const details = (result?.details ?? partial) as any
  const text = resultText(result)

  if (call.name === "bash" || call.name === "bash_output") {
    const d = details as BashDetails | undefined
    const out = d?.output ?? (result ? text : "")
    const shown = state === "running" ? out : out || text
    const exited = d && d.exitCode !== null && d.exitCode !== undefined
    // The ai-elements Terminal: the row above is the Trace line ("Run …", red on a non-zero exit); the body is a
    // plain code block of the command and what it printed, wrapped and capped in height.
    return (
      <div className="bg-code">
        {call.name === "bash" && (
          <div className="px-3 pt-2 font-mono text-[12px] whitespace-pre-wrap break-all select-text">
            <span className="select-none text-muted-foreground">$ </span>
            {a.command}
          </div>
        )}
        {(shown || state !== "running") && <OutputBlock text={shown} className="max-h-64" />}
        {exited && (
          <div className="flex items-center gap-2 px-3 pb-2 font-mono text-[11px] text-muted-foreground">
            <span className={cn(d!.exitCode !== 0 && "text-destructive")}>exit {d!.exitCode}</span>
            <span>{formatDuration(d!.durationMs)}</span>
            {d?.timedOut && <span className="text-destructive">{t("tool.timedOut")}</span>}
          </div>
        )}
      </div>
    )
  }
  if (call.name === "edit" || call.name === "write") {
    const d = details as EditDetails | undefined
    const diff = d?.diff ?? (call.name === "edit" ? simpleDiff(a.old_string ?? "", a.new_string ?? "") : simpleDiff("", a.content ?? ""))
    return (
      <>
        <DiffView diff={diff} />
        {state === "error" && <OutputBlock text={text} className="border-t text-destructive" />}
      </>
    )
  }
  if ((call.name === "read" || call.name === "browser_screenshot") && !result?.isError) {
    const index = result?.content.findIndex((c) => c.type === "image") ?? -1
    if (result && index >= 0) return <ToolImage block={result.content[index] as ImageBlock} toolCallId={result.toolCallId} index={index} />
    return <OutputBlock text={call.name === "read" ? stripLineNumbers(text) : text} language={call.name === "read" ? languageFromPath(String(a.path ?? "")) : undefined} />
  }
  if (call.name === "web_search" && details?.results) return <Sources results={details.results} />

  if (call.name === "memory_write") {
    return (
      <div className="select-text">
        <div className="border-b border-border/60 px-3 py-2 text-xs text-muted-foreground">{a.description}</div>
        <OutputBlock text={a.content ?? ""} />
        {state === "error" && <OutputBlock text={text} className="border-t text-destructive" />}
      </div>
    )
  }
  const showArgs = call.name.startsWith("mcp__") || !ICONS[call.name]
  return (
    <>
      {showArgs && <OutputBlock text={JSON.stringify(a, null, 2)} language="json" className="border-b border-border/60" />}
      {(result || state !== "running") && <OutputBlock text={text} className={cn(result?.isError && "text-destructive")} />}
    </>
  )
}

export function SubagentCard({
  call,
  result,
  partial,
  state,
  onOpen,
  expand,
}: {
  call: ToolCallBlock
  result?: ToolResultMsg
  partial?: any
  state: ToolState
  onOpen?: (id: string) => void
  expand?: boolean
}) {
  const d = (partial ?? result?.details) as SubagentDetails | undefined
  const [open, setOpen] = useState(!!expand)
  const text = resultText(result)
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <div className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {state === "running" ? <Spinner className="size-3.5" /> : <BotIcon className="size-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{call.arguments?.description ?? t("tool.task")}</div>
          <div className={cn("truncate text-xs text-muted-foreground", state === "running" && "text-shimmer")}>
            {state === "running" ? d?.lastActivity || t("tool.starting") : state === "error" ? t("tool.failed") : state === "done" ? t("tool.done") : t("tool.interrupted")}
            {d?.toolCalls ? t("tool.calls", { n: d.toolCalls }) : ""}
          </div>
        </div>
        {d?.sessionId && onOpen && (
          <Button variant="ghost" size="xs" onClick={() => onOpen(d.sessionId)}>
            <ExternalLinkIcon />
            {t("tool.viewRun")}
          </Button>
        )}
        {result && (
          <Button variant="ghost" size="icon-xs" aria-label={t("tool.toggleDetails")} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronRightIcon className={cn("transition-transform", open && "rotate-90")} />
          </Button>
        )}
      </div>
      {open && result && <OutputBlock text={text} className={cn("border-t bg-muted/30", result.isError && "text-destructive")} />}
    </div>
  )
}
