// Expand/collapse toggle pinned to the top-right corner on Send's right axis: appears once rendered
// content reaches 2+ lines, sits 4px above Send on 2 lines, and stays snapped to the top edge as height grows.
import { useLayoutEffect, useRef, useState } from "preact/hooks"
import { Maximize2Icon, Minimize2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { t } from "@/lib/i18n"

export { composerGutter } from "./composition-sync"

const HIT = "group/expand rounded-full border-0 p-0 hover:bg-transparent dark:hover:bg-transparent"
const DISC = "flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/80 ring-1 ring-border/50 transition-[background-color,color,transform] group-hover/expand:bg-muted-foreground/25 group-hover/expand:text-foreground group-active/expand:scale-95 pointer-coarse:size-8"

/** Pure-DOM 2-line check on `.cm-content`'s actual rendered height (zero CM6 hooks). */
export function useMultiline(touch: boolean, expanded: boolean) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [multiline, setMultiline] = useState(false)
  const minHeight = touch ? 78 : 70

  useLayoutEffect(() => {
    if (expanded) return
    const content = stageRef.current?.querySelector<HTMLElement>(".cm-content")
    if (!content) return
    const check = () => setMultiline(content.offsetHeight >= minHeight)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(content)
    return () => ro.disconnect()
  }, [minHeight, expanded])

  return { stageRef, multiline }
}

export function ExpandButton({
  visible,
  expanded,
  onToggle,
}: {
  visible: boolean
  expanded: boolean
  onToggle: () => void
}) {
  const label = expanded ? t("composer.collapse") : t("composer.expand")
  return (
    <div className="composer-expand" data-visible={visible ? "true" : "false"}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            tabIndex={visible ? 0 : -1}
            aria-hidden={!visible}
            aria-label={label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggle}
            className={HIT}
          >
            <span className={DISC}>
              {expanded ? <Minimize2Icon className="size-3.5!" /> : <Maximize2Icon className="size-3.5!" />}
            </span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {label} {expanded && <Kbd>Esc</Kbd>}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}
