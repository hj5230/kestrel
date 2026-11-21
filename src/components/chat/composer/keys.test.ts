// App shortcuts delegate all ordinary editing to CM6 and never consume IME confirmation or selected-text arrows.
import { describe, expect, test } from "bun:test"
import { EditorState } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { markdown } from "./markdown"
import { handleComposerKey, type KeyContext } from "./keys"

function fixture(doc = "", pos = doc.length) {
  let state = EditorState.create({ doc, selection: { anchor: pos }, extensions: [markdown()] })
  const calls: string[] = []
  const c: KeyContext = {
    menu: { open: false, items: [], index: 0, setIndex: () => calls.push("menu-index"), pick: () => calls.push("pick"), dismiss: () => calls.push("dismiss") },
    history: ["old", "recent"], historyIndex: -1, setHistoryIndex: () => calls.push("history"), setText: (s) => calls.push(s),
    sendKey: "enter", touch: false, submit: () => calls.push("send"), running: true, onAbort: () => calls.push("stop"),
  }
  const v = { get state() { return state }, composing: false, dispatch: (tr: any) => { state = tr.state ?? state.update(tr).state } } as unknown as EditorView
  const key = (key: string, props = {}) => {
    const e = { key, preventDefault: () => calls.push("prevent"), ...props } as unknown as KeyboardEvent
    return handleComposerKey(e, v, c)
  }
  return { c, v, calls, key }
}

describe("composer keys", () => {
  test("IME confirmation bypasses all lower keymaps without preventing the native event", () => {
    const f = fixture("中文")
    expect(f.key("Enter", { isComposing: true })).toBe(false)
    expect(f.key("Enter", { keyCode: 229 })).toBe(false)
    expect(f.calls).toEqual([])
  })
  test("Tab in prose stays focus navigation, code/list Tab uses CM6 indentation", () => {
    expect(fixture("plain").key("Tab")).toBe(false)
    const f = fixture("```\ncode\n```", 6)
    expect(f.key("Tab")).toBe(true)
    expect(f.v.state.doc.toString()).toBe("```\n  code\n```")
  })
  test("desktop Enter sends, Shift+Enter makes a newline", () => {
    const f = fixture("hello")
    f.key("Enter")
    expect(f.calls).toContain("send")
    const g = fixture("hello")
    g.key("Enter", { shiftKey: true })
    expect(g.v.state.doc.toString()).toBe("hello\n")
    expect(g.calls).not.toContain("send")
  })
  test("touch Enter and mod-enter preference make newlines; Mod+Enter explicitly sends", () => {
    const f = fixture("hi")
    f.c.touch = true
    f.key("Enter")
    expect(f.v.state.doc.toString()).toBe("hi\n")
    f.key("Enter", { metaKey: true })
    expect(f.calls).toContain("send")
    const g = fixture("hi")
    g.c.sendKey = "mod-enter"
    g.key("Enter")
    expect(g.v.state.doc.toString()).toBe("hi\n")
  })
  test("Enter inside a fence edits, never sends", () => {
    const f = fixture("```ts")
    f.key("Enter")
    expect(f.v.state.doc.toString()).toBe("```ts\n\n```")
    expect(f.calls).not.toContain("send")
  })
  test("completion wins over sending and clamps a stale index", () => {
    const f = fixture("/")
    f.c.menu.open = true
    f.c.menu.items = [{ key: "x", label: "x", insert: "x", kind: "builtin" }]
    f.c.menu.index = 10
    f.key("Enter")
    expect(f.calls).toEqual(["prevent", "pick"])
  })
  test("Escape dismisses a menu before stopping a run", () => {
    const f = fixture()
    f.c.menu.open = true
    f.c.menu.items = [{ key: "x", label: "x", insert: "x", kind: "builtin" }]
    f.key("Escape")
    expect(f.calls).toContain("dismiss")
    expect(f.calls).not.toContain("stop")
    f.c.menu.open = false
    f.key("Escape")
    expect(f.calls).toContain("stop")
  })
  test("history is available only at the start, and Shift+Arrow stays a selection command", () => {
    const f = fixture()
    expect(f.key("ArrowUp", { shiftKey: true })).toBe(false)
    f.key("ArrowUp")
    expect(f.calls).toContain("recent")
    expect(fixture("draft").key("ArrowUp")).toBe(false)
  })
})
