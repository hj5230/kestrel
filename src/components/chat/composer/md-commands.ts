// Pure CM6 Markdown formatting commands for the desktop full-height toolbar and keyboard shortcuts.
// Every command dispatches a standard CM6 transaction so undo/redo and live preview stay in sync.
import { EditorSelection, type EditorState, type StateCommand, type TransactionSpec } from "@codemirror/state"
import type { KeyBinding } from "@codemirror/view"

/** Toggles symmetric inline markers (**, *, ~~, `) around each selection, or inserts a pair around the caret. */
export function toggleWrap(marker: string): StateCommand {
  const len = marker.length
  const isSingleStar = marker === "*"
  return ({ state, dispatch }) => {
    const doc = state.doc
    const tr = state.changeByRange((range) => {
      const selected = state.sliceDoc(range.from, range.to)
      const before = range.from >= len ? state.sliceDoc(range.from - len, range.from) : ""
      const after = range.to + len <= doc.length ? state.sliceDoc(range.to, range.to + len) : ""

      // For single `*` italic, odd star runs (* or ***) mean italic is active; even (**) means bold only.
      const countStars = (pos: number, step: -1 | 1) => {
        let n = 0
        for (let p = pos; step < 0 ? p > 0 : p < doc.length; p += step) {
          const ch = step < 0 ? state.sliceDoc(p - 1, p) : state.sliceDoc(p, p + 1)
          if (ch !== "*") break
          n++
        }
        return n
      }

      const wrappedOutside = isSingleStar
        ? countStars(range.from, -1) % 2 === 1 && countStars(range.to, 1) % 2 === 1
        : before === marker && after === marker

      if (wrappedOutside) {
        return {
          changes: [
            { from: range.from - len, to: range.from, insert: "" },
            { from: range.to, to: range.to + len, insert: "" },
          ],
          range: EditorSelection.range(range.from - len, range.to - len),
        }
      }

      const wrappedInside =
        selected.length >= len * 2 &&
        selected.startsWith(marker) &&
        selected.endsWith(marker) &&
        (!isSingleStar || (!selected.startsWith("**") && !selected.endsWith("**")))

      if (wrappedInside) {
        const inner = selected.slice(len, -len)
        return {
          changes: { from: range.from, to: range.to, insert: inner },
          range: EditorSelection.range(range.from, range.from + inner.length),
        }
      }

      return {
        changes: { from: range.from, to: range.to, insert: `${marker}${selected}${marker}` },
        range: range.empty
          ? EditorSelection.cursor(range.from + len)
          : EditorSelection.range(range.from + len, range.to + len),
      }
    })
    dispatch(state.update(tr, { userEvent: "input.format", scrollIntoView: true }))
    return true
  }
}

function selectedLines(state: EditorState) {
  const seen = new Set<number>()
  const lines = []
  for (const r of state.selection.ranges) {
    const first = state.doc.lineAt(r.from).number
    const endPos = r.to > r.from && state.doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to
    const last = state.doc.lineAt(endPos).number
    for (let n = first; n <= last; n++) {
      if (!seen.has(n)) {
        seen.add(n)
        lines.push(state.doc.line(n))
      }
    }
  }
  return lines
}

function toggleLinePrefix(pattern: RegExp, makePrefix: (index: number) => string, stripOther?: RegExp): StateCommand {
  return ({ state, dispatch }) => {
    const lines = selectedLines(state)
    const allHave = lines.every((l) => pattern.test(l.text))
    const changes = lines.map((line, i) => {
      const m = pattern.exec(line.text)
      if (allHave && m) return { from: line.from, to: line.from + m[0].length, insert: "" }
      if (!allHave && m) return { from: line.from, to: line.from, insert: "" }
      const other = stripOther?.exec(line.text)
      const replaceTo = other ? line.from + other[0].length : line.from
      return { from: line.from, to: replaceTo, insert: makePrefix(i) }
    })
    dispatch(state.update({ changes, userEvent: "input.format", scrollIntoView: true }))
    return true
  }
}

const LIST_PREFIX = /^(?:-\s\[[ xX]\]\s|[-+*]\s|\d+[.)]\s)/

export const toggleBold = toggleWrap("**")
export const toggleItalic = toggleWrap("*")
export const toggleStrike = toggleWrap("~~")
export const toggleInlineCode = toggleWrap("`")

export const toggleHeading: StateCommand = ({ state, dispatch }) => {
  const lines = selectedLines(state)
  const changes = lines.map((line) => {
    const m = /^(#{1,6})\s/.exec(line.text)
    if (!m) return { from: line.from, to: line.from, insert: "## " }
    if (m[1].length === 2) return { from: line.from, to: line.from + m[0].length, insert: "### " }
    return { from: line.from, to: line.from + m[0].length, insert: "" }
  })
  dispatch(state.update({ changes, userEvent: "input.format", scrollIntoView: true }))
  return true
}

export const toggleBulletList = toggleLinePrefix(/^[-+*]\s(?!\[[ xX]\]\s)/, () => "- ", LIST_PREFIX)
export const toggleOrderedList = toggleLinePrefix(/^\d+[.)]\s/, (i) => `${i + 1}. `, LIST_PREFIX)
export const toggleTaskList = toggleLinePrefix(/^-\s\[[ xX]\]\s/, () => "- [ ] ", LIST_PREFIX)
export const toggleQuote = toggleLinePrefix(/^>\s?/, () => "> ")

export const insertCodeBlock: StateCommand = ({ state, dispatch }) => {
  const range = state.selection.main
  const selected = state.sliceDoc(range.from, range.to)
  const line = state.doc.lineAt(range.from)
  const prefix = range.from > line.from ? "\n" : ""
  const suffix = range.to < state.doc.lineAt(range.to).to ? "\n" : ""
  const insert = `${prefix}\`\`\`\n${selected}\n\`\`\`${suffix}`
  const bodyStart = range.from + prefix.length + 4
  const selection = selected
    ? EditorSelection.range(bodyStart, bodyStart + selected.length)
    : EditorSelection.cursor(bodyStart)
  dispatch(state.update({ changes: { from: range.from, to: range.to, insert }, selection, userEvent: "input.format", scrollIntoView: true }))
  return true
}

export const insertLink: StateCommand = ({ state, dispatch }) => {
  const range = state.selection.main
  const selected = state.sliceDoc(range.from, range.to)
  let spec: TransactionSpec
  if (/^https?:\/\/\S+$/.test(selected)) {
    const insert = `[](${selected})`
    spec = { changes: { from: range.from, to: range.to, insert }, selection: EditorSelection.cursor(range.from + 1) }
  } else if (selected) {
    const url = "https://"
    const insert = `[${selected}](${url})`
    const urlStart = range.from + selected.length + 3
    spec = { changes: { from: range.from, to: range.to, insert }, selection: EditorSelection.range(urlStart, urlStart + url.length) }
  } else {
    const insert = "[](https://)"
    spec = { changes: { from: range.from, to: range.to, insert }, selection: EditorSelection.cursor(range.from + 1) }
  }
  dispatch(state.update(spec, { userEvent: "input.format", scrollIntoView: true }))
  return true
}

export const insertTable: StateCommand = ({ state, dispatch }) => {
  const range = state.selection.main
  const line = state.doc.lineAt(range.from)
  const before = line.text.slice(0, range.from - line.from).trim().length > 0 ? "\n\n" : range.from > 0 && state.sliceDoc(range.from - 1, range.from) !== "\n" ? "\n" : ""
  const table = "| Column 1 | Column 2 |\n| --- | --- |\n|  |  |"
  const insert = `${before}${table}`
  const selFrom = range.from + before.length + 2
  dispatch(state.update({
    changes: { from: range.from, to: range.to, insert },
    selection: EditorSelection.range(selFrom, selFrom + "Column 1".length),
    userEvent: "input.format",
    scrollIntoView: true,
  }))
  return true
}

export const mdFormatKeymap: KeyBinding[] = [
  { key: "Mod-b", run: toggleBold },
  { key: "Mod-i", run: toggleItalic },
  { key: "Mod-Shift-x", run: toggleStrike },
  { key: "Mod-e", run: toggleInlineCode },
  { key: "Mod-k", run: insertLink },
]
