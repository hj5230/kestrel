// The "ⓘ" beside a label: hover-only tooltip with a short grace period so moving onto the text keeps it open.
// Never responds to clicks.
import type { ComponentChildren } from "preact"
import { useEffect, useRef, useState } from "preact/hooks"
import { InfoIcon } from "lucide-react"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"

const OPEN_MS = 220
const CLOSE_MS = 150

export function InfoTip({ children }: { children: ComponentChildren }) {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const later = (next: boolean, ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(next), ms)
  }
  const stay = () => clearTimeout(timer.current)
  useEffect(() => () => clearTimeout(timer.current), [])

  const onEnter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return
    later(true, open ? 0 : OPEN_MS)
  }
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return
    later(false, CLOSE_MS)
  }

  return (
    <Popover open={open}>
      <PopoverAnchor asChild>
        <span
          aria-hidden="true"
          onPointerEnter={onEnter}
          onPointerLeave={onLeave}
          className="inline-flex size-4 shrink-0 cursor-default select-none items-center justify-center rounded-full text-muted-foreground/70 hover:text-foreground"
        >
          <InfoIcon className="size-3.5" />
        </span>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        sideOffset={6}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        onPointerEnter={stay}
        onPointerLeave={onLeave}
        className="w-auto max-w-[min(18rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed font-normal text-muted-foreground"
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
