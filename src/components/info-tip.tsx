// The "ⓘ" beside a label: an explanation that stays out of the way until asked for.
// A popover driven by hover with a short grace period, so moving from the icon onto the text keeps it open; a tap
// or click toggles it (touch has no hover). The kit's Tooltip closed again at once on this 16px trigger.
import type { ComponentChildren } from "preact"
import { useEffect, useRef, useState } from "preact/hooks"
import { InfoIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { t } from "@/lib/i18n"

const OPEN_MS = 250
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
  const hover = {
    onPointerEnter: (e: PointerEvent) => e.pointerType === "mouse" && later(true, open ? 0 : OPEN_MS),
    onPointerLeave: (e: PointerEvent) => e.pointerType === "mouse" && later(false, CLOSE_MS),
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("common.moreInfo")}
          {...hover}
          className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-6"
        >
          <InfoIcon className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        sideOffset={6}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onPointerEnter={stay}
        onPointerLeave={hover.onPointerLeave}
        className="w-auto max-w-[min(18rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed font-normal text-muted-foreground"
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
