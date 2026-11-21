// Prefer official Markdown continuation/indent commands. Only automatic closing of a just-opened fence is ours.
import { EditorSelection, type StateCommand } from "@codemirror/state"
import { syntaxTree } from "@codemirror/language"
import { insertNewlineContinueMarkupCommand } from "@codemirror/lang-markdown"
import { insertNewlineAndIndent } from "@codemirror/commands"

const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false })

export const newline: StateCommand = (target) => {
  const { state, dispatch } = target
  const range = state.selection.main
  const line = state.doc.lineAt(range.head)
  if (state.selection.ranges.length === 1 && range.empty && range.head === line.to) {
    let node = syntaxTree(state).resolveInner(range.head, -1)
    while (node.parent && node.name !== "FencedCode") node = node.parent
    if (node.name === "FencedCode" && node.getChildren("CodeMark").length === 1 && state.doc.lineAt(node.from).number === line.number) {
      const mark = node.getChild("CodeMark")!
      const fence = state.sliceDoc(mark.from, mark.to)
      const indent = line.text.slice(0, mark.from - line.from)
      // A container marker is not indentation: duplicating "- " or "> " would create a new item/quote.
      // Keep quote prefixes, but replace a list marker with its content-column indentation.
      if (/\S/.test(indent)) {
        const continuation = indent.replace(/(?:\d+[.)]|[-+*])/g, (marker) => " ".repeat(marker.length))
        dispatch(state.update({ changes: { from: range.head, insert: `\n${continuation}` }, selection: EditorSelection.cursor(range.head + 1 + continuation.length), userEvent: "input", scrollIntoView: true }))
        return true
      }
      dispatch(state.update({ changes: { from: range.head, insert: `\n${indent}\n${indent}${fence}` }, selection: EditorSelection.cursor(range.head + 1 + indent.length), userEvent: "input", scrollIntoView: true }))
      return true
    }
  }
  return continueMarkup(target) || insertNewlineAndIndent(target)
}
