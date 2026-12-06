import { useState } from "preact/hooks"
import { CheckIcon, ChevronRightIcon, CircleDashedIcon, ListChecksIcon, XIcon, BanIcon } from "lucide-react"
import type { AskDetails, EditDetails, ToolCallBlock, ToolResultMsg } from "@shared/protocol"
import { Spinner } from "@/components/ui/spinner"
import { Badge } from "@/components/ui/badge"
import { QuestionSummary } from "./question-card"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { TodoList, Body, SubagentCard } from "./tool-body"
import { stepRow, stepIndent, stepChevron, stepGuide } from "./step-row"
import { Fold } from "./fold"
import { toolIcon, toolLabel, summary, type ToolState } from "./tool-meta"
export { toolIcon, toolLabel, summary, type ToolState } from "./tool-meta"

export function ToolCallView({
  call,
  result,
  partial,
  state,
  onOpenSubagent,
  expand,
}: {
  call: ToolCallBlock
  result?: ToolResultMsg
  partial?: any
  state: ToolState
  onOpenSubagent?: (id: string) => void
  expand?: boolean
}) {
  const isEdit = call.name === "edit" || call.name === "write"
  const editLines = isEdit ? ((result?.details as EditDetails | undefined)?.added ?? 0) + ((result?.details as EditDetails | undefined)?.removed ?? 0) : 0
  const [open, setOpen] = useState(
    expand || (state === "running" && call.name === "bash") || (isEdit && state === "done" && editLines > 0 && editLines <= 30),
  )

  if (call.name === "task") return <SubagentCard call={call} result={result} partial={partial} state={state} onOpen={onOpenSubagent} expand={expand} />
  if (call.name === "ask_user" && (result?.details as AskDetails | undefined)?.questions) {
    return <QuestionSummary details={result!.details as AskDetails} />
  }
  if (call.name === "todo_write") {
    return (
      <div>
        <div className={cn(stepRow, "text-muted-foreground")}>
          <ListChecksIcon className="size-3.5 shrink-0" />
          {t("chat.plan")}
        </div>
        <div className={stepIndent}><TodoList todos={call.arguments?.todos ?? []} /></div>
      </div>
    )
  }

  const Icon = toolIcon(call.name)
  const label = toolLabel(call.name)
  const d = result?.details as any
  const isEditDetails = isEdit && d && typeof d.added === "number"

  // A Trace line: muted until hovered, red when it failed, the chevron right after the text, the body under a
  // guide line that opens by height.
  return (
    <div className="group/tool">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(stepRow, "text-muted-foreground hover:text-foreground", state === "pending" && "opacity-60")}
      >
          {/* Only the failure marks are red (this icon and the ✕ at the end); the text keeps its colour. */}
          <Icon className={cn("size-3.5 shrink-0", state === "error" && "text-destructive")} />
          <span className={cn("shrink-0 font-medium", state === "running" && "text-shimmer")}>{label}</span>
          <span className="min-w-0 truncate font-mono text-[12px] opacity-80">{summary(call)}</span>
          {isEditDetails && (
            <span className="shrink-0 font-mono text-[11px]">
              <span className="text-success">+{d.added}</span> <span className="text-destructive">-{d.removed}</span>
            </span>
          )}
          {call.name === "bash" && d?.exitCode !== undefined && d?.exitCode !== null && d.exitCode !== 0 && (
            <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
              exit {d.exitCode}
            </Badge>
          )}
          <ChevronRightIcon className={cn(stepChevron, open && "rotate-90")} />
          <span className="ml-auto flex size-4 shrink-0 items-center justify-center">
            {state === "running" ? (
              <Spinner className="size-3.5 text-muted-foreground" />
            ) : state === "pending" ? (
              <CircleDashedIcon className="size-3.5 text-warning" />
            ) : state === "error" ? (
              <XIcon className="size-3.5 text-destructive" />
            ) : state === "denied" || state === "interrupted" ? (
              <BanIcon className="size-3.5 text-muted-foreground" />
            ) : (
              <CheckIcon className="size-3.5 text-muted-foreground/60 opacity-0 transition-opacity group-hover/tool:opacity-100" />
            )}
          </span>
      </button>
      <Fold open={open} className={cn("mt-1 mb-1.5", stepGuide)}>
        <div className="overflow-hidden rounded-lg border bg-card">
          <Body call={call} result={result} partial={partial} state={state} />
        </div>
      </Fold>
    </div>
  )
}

export { TodoList }
