// Shared geometry for one-line process rows: thinking, tool calls, step groups and a folded plan.
// The hover fill reaches 8px past the text column on both sides, so the row's icon starts on the same
// vertical line as reply text and its chevron ends on the column's right edge.
export const stepRow =
  "-mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] transition-colors pointer-coarse:min-h-10"

/** Content under a step row starts where the row's label does: a 14px icon plus the 8px gap. */
export const stepIndent = "ml-[22px]"
