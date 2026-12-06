// The "ⓘ" beside a label: an explanation that stays out of the way until asked for.
// A tooltip on hover with a mouse; a tap opens a popover on touch, where hover does not exist.
import type { ComponentChildren } from "preact"
import { InfoIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { isTouch } from "@/lib/platform"
import { t } from "@/lib/i18n"

export function InfoTip({ children }: { children: ComponentChildren }) {
  const trigger = (
    <button
      type="button"
      aria-label={t("common.moreInfo")}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-6"
    >
      <InfoIcon className="size-3.5" />
    </button>
  )
  if (isTouch)
    return (
      <Popover>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent side="top" className="w-auto max-w-[min(18rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          {children}
        </PopoverContent>
      </Popover>
    )
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent side="top" className="block leading-relaxed">
        {children}
      </TooltipContent>
    </Tooltip>
  )
}
