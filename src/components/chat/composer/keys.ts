// App shortcuts run before CM6's standard keymaps. Returning false delegates normal editing, navigation and
// undo to CM6. IME events must never send a message or accept a completion.
import type { EditorView } from "@codemirror/view"
import { indentLess, indentMore } from "@codemirror/commands"
import { syntaxTree } from "@codemirror/language"
import type { MenuItem } from "./completion-types"
import { inCode } from "./markdown"
import { newline } from "./commands"

export interface KeyContext {
  menu: { open: boolean; items: MenuItem[]; index: number; setIndex: (f: (i: number) => number) => void; pick: (item: MenuItem) => void; dismiss: () => void }
  cue?: { active: boolean; total: number; accept: () => void; cycle: (dir: 1 | -1) => void; dismiss: () => void }
  running?: boolean
  onAbort?: () => void
  expanded?: boolean
  onCollapse?: () => void
  history: string[]
  historyIndex: number
  setHistoryIndex: (i: number) => void
  setText: (text: string) => void
  sendKey: "enter" | "mod-enter"
  touch: boolean
  submit: () => void
}

export function handleComposerKey(e: KeyboardEvent, view: EditorView, c: KeyContext): boolean {
  // The capture listener bypasses CM6 keymaps for native composition events without cancelling them.
  if (e.isComposing || e.keyCode === 229 || view.composing) return false
  const take = (fn: () => unknown) => { e.preventDefault(); fn(); return true }
  const { state } = view
  const { from, to } = state.selection.main
  const text = state.doc.toString()
  const { menu } = c
  if (menu.open && menu.items.length) {
    const n = menu.items.length
    if (e.key === "ArrowDown") return take(() => menu.setIndex((i) => (i + 1) % n))
    if (e.key === "ArrowUp") return take(() => menu.setIndex((i) => (i - 1 + n) % n))
    if (e.key === "Enter" || e.key === "Tab") return take(() => menu.pick(menu.items[Math.min(menu.index, n - 1)]))
    if (e.key === "Escape") return take(menu.dismiss)
  }
  if (e.key === "Escape" && c.running && c.onAbort) return take(c.onAbort)
  if (e.key === "Escape" && c.expanded && c.onCollapse) return take(c.onCollapse)
  if (c.cue?.active && c.historyIndex < 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (e.key === "Tab") return take(c.cue.accept)
    if (e.key === "ArrowDown") return take(() => c.cue!.cycle(1))
    if (e.key === "ArrowUp") return take(() => c.cue!.cycle(-1))
    if (e.key === "Escape") return take(c.cue.dismiss)
  }
  if (e.key === "ArrowUp" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && c.history.length && (text === "" || c.historyIndex >= 0) && from === 0 && to === 0) {
    return take(() => {
      const next = Math.min(c.historyIndex + 1, c.history.length - 1)
      c.setHistoryIndex(next)
      c.setText(c.history[c.history.length - 1 - next])
    })
  }
  if (e.key === "ArrowDown" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && c.historyIndex >= 0) {
    return take(() => {
      const next = c.historyIndex - 1
      c.setHistoryIndex(next)
      c.setText(next >= 0 ? c.history[c.history.length - 1 - next] : "")
    })
  }
  if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    let node = syntaxTree(state).resolveInner(from, 1)
    while (node.parent && !["ListItem", "FencedCode", "CodeBlock"].includes(node.name)) node = node.parent
    if (!["ListItem", "FencedCode", "CodeBlock"].includes(node.name)) return false
    return (e.shiftKey ? indentLess : indentMore)(view) ? take(() => {}) : false
  }
  if (e.key !== "Enter" || e.altKey) return false
  if (e.metaKey || e.ctrlKey) return take(c.submit)
  if (c.touch || e.shiftKey || c.sendKey === "mod-enter" || inCode(state)) return take(() => newline(view))
  return take(c.submit)
}
