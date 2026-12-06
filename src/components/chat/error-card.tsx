// A failed turn, drawn like the ai-elements StackTrace: a red Trace line with the error's first line, and under
// a guide line the message in monospace, the frames that point at code, and the framework frames folded away.
import { useState } from "preact/hooks"
import { ChevronRightIcon, FileCodeIcon, LayersIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { CopyButton } from "./messages"
import { Fold } from "./fold"
import { stepChevron, stepGuide, stepRow } from "./step-row"

const FRAME = /^at\s/
const internal = (line: string) => line.includes("node_modules") || line.includes("node:")

export function ErrorCard({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const lines = message.trim().split("\n").map((l) => l.trim())
  const [headline, ...rest] = lines
  const frames = rest.filter((l) => FRAME.test(l))
  const body = rest.filter((l) => !FRAME.test(l)).join("\n").trim()
  const own = frames.filter((l) => !internal(l))
  const framework = frames.filter(internal)
  const more = !!(body || frames.length)
  const [open, setOpen] = useState(true)
  const [showFramework, setShowFramework] = useState(false)
  return (
    <div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={!more}
          aria-expanded={more ? open : undefined}
          onClick={() => setOpen(!open)}
          className={cn(stepRow, "w-auto min-w-0 flex-1 text-destructive")}
        >
          <TriangleAlertIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {t("msg.failed")}: {headline}
          </span>
          {more && <ChevronRightIcon className={cn(stepChevron, open && "rotate-90")} />}
        </button>
        <span className="flex shrink-0 items-center text-muted-foreground">
          <CopyButton text={message.trim()} />
        </span>
      </div>
      <Fold open={open && more} className={cn("mt-1 mb-1 grid gap-2", stepGuide)}>
        <p className="font-mono text-xs break-words whitespace-pre-wrap text-destructive select-text">{headline}</p>
        {body && <pre className="max-h-64 overflow-auto rounded-md bg-code p-3 font-mono text-xs whitespace-pre-wrap break-all text-muted-foreground select-text">{body}</pre>}
        {own.map((l) => (
          <div key={l} className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
            <FileCodeIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate font-mono text-xs select-text">{l.replace(FRAME, "")}</span>
          </div>
        ))}
        {framework.length > 0 && (
          <div>
            <button type="button" aria-expanded={showFramework} onClick={() => setShowFramework(!showFramework)} className={cn(stepRow, "w-auto text-muted-foreground hover:text-foreground")}>
              <LayersIcon className="size-3.5 shrink-0" />
              <span>{t("msg.frameworkFrames", { n: framework.length })}</span>
              <ChevronRightIcon className={cn(stepChevron, showFramework && "rotate-90")} />
            </button>
            <Fold open={showFramework} className="mt-1">
              <ol className="grid gap-1 overflow-x-auto rounded-md bg-code p-3 font-mono text-xs text-muted-foreground select-text">
                {framework.map((l) => (
                  <li key={l} className="whitespace-nowrap">{l}</li>
                ))}
              </ol>
            </Fold>
          </div>
        )}
      </Fold>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          <RotateCcwIcon />
          {t("common.retry")}
        </Button>
      )}
    </div>
  )
}
