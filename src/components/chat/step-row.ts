// Shared geometry for one-line process rows: thinking, tool calls, step groups and a folded plan.
// The hover fill reaches 8px past the text column on both sides, so the row's icon starts on the same
// vertical line as reply text and its chevron ends on the column's right edge.
// No colour transition: a 150ms fade makes hover highlights trail the pointer when scanning trace rows.
export const stepRow =
  "-mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] pointer-coarse:text-sm pointer-coarse:min-h-10"

/** Content under a step row starts where the row's label does: a 14px icon plus the 8px gap. */
export const stepIndent = "ml-[22px]"

/** The fold chevron, as in the ai-elements Trace: right after the title, turning a quarter when open. */
export const stepChevron = "size-3.5 shrink-0 opacity-60 transition-transform duration-200"

/** What a step reveals: a guide line under the row's icon centre (7px in), the content at the label's edge
 *  (7 + 1 + 14 = 22px, the same as stepIndent). This is the Trace's collapsible content. */
export const stepGuide = "ml-[7px] border-l pl-[14px]"

/** Radix collapsible content opens and closes by height, like the Trace (tw-animate's collapsible keyframes).
 *  For content that is mounted only while open, wrap it in `.fold` instead (motion.css). */
export const stepRevealOpen = "overflow-hidden data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up"
