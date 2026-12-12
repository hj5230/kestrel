// Inserts a Markdown blockquote at the composer caret, escaping enclosing Markdown elements
// (code blocks, tables, headings, lists, blockquotes, inline formatting) so structure stays valid
// and placing the caret on a fresh line outside the blockquote.
import { EditorSelection, type EditorState, type Transaction } from "@codemirror/state"
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"

const ATOMIC_MD_NODES = new Set([
  "FencedCode",
  "CodeBlock",
  "Table",
  "Blockquote",
  "ATXHeading1",
  "ATXHeading2",
  "ATXHeading3",
  "ATXHeading4",
  "ATXHeading5",
  "ATXHeading6",
  "SetextHeading1",
  "SetextHeading2",
  "BulletList",
  "OrderedList",
  "HTMLBlock",
  "StrongEmphasis",
  "Emphasis",
  "Strikethrough",
  "InlineCode",
  "Link",
  "Image",
  "Autolink",
  "HTMLTag",
])

/** Formats raw selected text as a Markdown blockquote, preserving blank lines within the quote. */
export function formatBlockquote(raw: string): string {
  const trimmed = raw.replace(/\r\n?/g, "\n").trim()
  if (!trimmed) return ""
  return trimmed
    .split("\n")
    .map((line) => (line.length ? `> ${line}` : ">"))
    .join("\n")
}

/** Finds a safe insertion offset: stays at `pos` in plain prose, or jumps after any enclosing Markdown element. */
export function quoteInsertionPos(state: EditorState, pos: number): number {
  const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state)
  let target = pos
  for (const side of [0, -1, 1] as const) {
    for (let node = tree.resolveInner(pos, side); node; node = node.parent!) {
      if (ATOMIC_MD_NODES.has(node.name) && node.from < pos && pos < node.to) {
        if (node.to > target) target = node.to
      }
    }
  }
  return target
}

export function insertQuote(target: { state: EditorState; dispatch: (tr: Transaction) => void }, raw: string): boolean {
  const quote = formatBlockquote(raw)
  if (!quote) return false
  const { state } = target
  const caret = state.selection.main.to
  const pos = quoteInsertionPos(state, caret)
  const before = pos > 0 ? state.sliceDoc(Math.max(0, pos - 2), pos) : ""
  const prefix = pos === 0 || before === "\n\n" ? "" : before.endsWith("\n") ? "\n" : "\n\n"
  const suffix = "\n\n"
  const insert = `${prefix}${quote}${suffix}`
  const nextCaret = pos + insert.length
  target.dispatch(
    state.update({
      changes: { from: pos, to: pos, insert },
      selection: EditorSelection.cursor(nextCaret),
      userEvent: "input.quote",
      scrollIntoView: true,
    }),
  )
  return true
}
