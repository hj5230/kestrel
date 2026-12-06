// The two looks a picker's trigger takes: a quiet chip in the composer toolbar, or, in a settings row, the same
// bordered box with a chevron as the kit's Select, so every dropdown on a settings page reads alike.
import { ChevronDownIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/** Mirrors SelectTrigger at size "sm" (components/ui/select.tsx). */
const FIELD =
  "h-7 justify-between gap-1.5 rounded-[min(var(--radius-md),10px)] border border-input bg-transparent pr-2 pl-2.5 text-sm font-normal text-foreground hover:bg-input/50 hover:text-foreground aria-expanded:bg-input/50 dark:bg-input/30 dark:hover:bg-input/50"
const CHIP = "gap-1 px-2 text-muted-foreground hover:text-foreground"

export function triggerClass(field: boolean | undefined, ...extra: (string | false | undefined)[]) {
  return cn(field ? FIELD : CHIP, ...extra)
}

/** Fields always show the chevron; chips only where `chip` asks for it. */
export function TriggerChevron({ field, chip }: { field?: boolean; chip?: boolean }) {
  if (field) return <ChevronDownIcon className="size-4 text-muted-foreground" />
  return chip ? <ChevronDownIcon className="opacity-60" /> : null
}
