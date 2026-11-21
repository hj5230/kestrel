// Obsidian-like source reveal, not another editor: CM6 owns text, layout, selection and history. Replacements
// remove inactive syntax from layout without changing the document. Direct state decorations may span lines;
// atomic ranges keep keyboard movement out of hidden syntax. Focus is state so blur also recomputes the preview.
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state"
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view"
import { syntaxTree } from "@codemirror/language"
import type { SyntaxNode } from "@lezer/common"
import { previewRules } from "./preview-rules"
import { MarkerWidget } from "./preview-widgets"

export const sourceFocus = StateEffect.define<boolean>()
export const composingSource = StateEffect.define<boolean>()
const composing = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => e.is(composingSource) ? e.value : v, value),
})
const focused = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => e.is(sourceFocus) ? e.value : v, value),
})

/** Endpoints count as adjacent: moving onto a formatted span reveals the source before the next edit. */
export function touches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from)
}

function sourceVisible(state: EditorState, node: SyntaxNode, byLine = false): boolean {
  if (!state.field(focused)) return false
  return touches(state, byLine ? state.doc.lineAt(node.from).from : node.from, byLine ? state.doc.lineAt(node.to).to : node.to)
}

export function previewDecorations(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = []
  const hide = (from: number, to: number, block = false, inclusiveStart = false, inclusiveEnd = false) => {
    if (to > from) out.push(Decoration.replace({ block, inclusiveStart, inclusiveEnd, hiddenSyntax: true }).range(from, to))
  }
  const line = (at: number, cls: string) => out.push(Decoration.line({ class: cls }).range(at))
  syntaxTree(state).iterate({
    enter(ref) {
      const node = ref.node
      if (node.name === "FencedCode" || node.name === "CodeBlock") {
        const first = state.doc.lineAt(node.from)
        const last = state.doc.lineAt(node.to)
        const marks = node.getChildren("CodeMark")
        const closed = marks.length === 2
        const visible = sourceVisible(state, node, true)
        // Unclosed/empty blocks stay editable source. Complete inactive blocks hide entire fence lines,
        // including their line break, rather than leaving invisible editable rows behind.
        const collapse = node.name === "FencedCode" && !state.sliceDoc(first.from, node.from).trim() && closed && last.number > first.number + 1 && !visible
        const a = first.number + (collapse ? 1 : 0)
        const b = last.number - (collapse ? 1 : 0)
        for (let n = a; n <= b; n++) {
          line(state.doc.line(n).from, `cm-md-code-line${n === a ? " cm-md-code-first" : ""}${n === b ? " cm-md-code-last" : ""}`)
        }
        if (collapse) {
          hide(first.from, state.doc.line(a).from, true, true, false)
          hide(state.doc.line(b).to, last.to, true, false, true)
        } else for (const mark of marks) out.push(Decoration.mark({ class: "cm-md-marker" }).range(mark.from, mark.to))
        return false
      }
      const rule = previewRules[node.name]
      if (rule) {
        out.push(Decoration.mark({ class: rule.className }).range(node.from, node.to))
        const visible = sourceVisible(state, node, rule.reveal === "line")
        const children: SyntaxNode[] = []
        for (let c = node.firstChild; c; c = c.nextSibling) children.push(c)
        // A link's label remains live text, not a widget. Hide the whole destination suffix (including
        // whitespace/title) so there are no leftover invisible cursor stops between separate marks.
        if (node.name === "Link" && !visible) {
          const close = children.find((c) => c.name === "LinkMark" && state.sliceDoc(c.from, c.to) === "]")
          hide(node.from, node.from + 1)
          if (close) hide(close.from, node.to)
        } else for (const child of children) {
          if (!rule.markers.includes(child.name)) continue
          if (visible) out.push(Decoration.mark({ class: "cm-md-marker" }).range(child.from, child.to))
          else {
            const extra = child.name === "HeaderMark" && state.sliceDoc(child.to, child.to + 1) === " " ? 1 : 0
            hide(child.from, child.to + extra)
          }
        }
      }
      if (node.name === "QuoteMark") {
        line(state.doc.lineAt(node.from).from, "cm-md-quote")
        if (!sourceVisible(state, node, true)) hide(node.from, node.to + (state.sliceDoc(node.to, node.to + 1) === " " ? 1 : 0))
      }
      if (node.name === "ListMark" || node.name === "TaskMarker") {
        const task = node.name === "TaskMarker"
        const bullet = /^[*+-]$/.test(state.sliceDoc(node.from, node.to))
        if (!sourceVisible(state, node, true) && (task || bullet)) {
          out.push(Decoration.replace({ widget: new MarkerWidget(task ? "task" : "bullet", /x/i.test(state.sliceDoc(node.from, node.to))), hiddenSyntax: true }).range(node.from, node.to))
        } else out.push(Decoration.mark({ class: "cm-md-marker" }).range(node.from, node.to))
      }
      if (node.name === "HorizontalRule") line(state.doc.lineAt(node.from).from, "cm-md-rule")
      if (node.name === "Table") {
        const first = state.doc.lineAt(node.from).number, last = state.doc.lineAt(node.to).number
        for (let n = first; n <= last; n++) line(state.doc.line(n).from, "cm-md-table")
      }
      // Images stay source in a chat draft: never load arbitrary URLs or execute embedded HTML while typing.
      if (node.name === "Image" || node.name === "HTMLBlock" || node.name === "HTMLTag") return false
    },
  })
  return Decoration.set(out, true)
}

export const previewField = StateField.define<DecorationSet>({
  create: previewDecorations,
  update: (value, tr) => tr.state.field(composing) ? value.map(tr.changes) : previewDecorations(tr.state),
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => {
    const hidden: Range<Decoration>[] = []
    view.state.field(field).between(0, view.state.doc.length, (from, to, deco) => { if (deco.spec.hiddenSyntax) hidden.push(deco.range(from, to)) })
    return Decoration.set(hidden, true)
  })],
})

export const livePreview: Extension = [focused, composing, EditorView.focusChangeEffect.of((_state, on) => sourceFocus.of(on)), previewField]
