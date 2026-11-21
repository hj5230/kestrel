// State-level contract tests: transformations never rewrite source, source follows selection/focus, and official
// Markdown editing plus undo use CM6 transactions. DOM geometry and browser input are tested in the preview.
import { describe, expect, test } from "bun:test"
import { EditorSelection, EditorState } from "@codemirror/state"
import { history, undo } from "@codemirror/commands"
import { markdown, inCode } from "./markdown"
import { livePreview, previewField, sourceFocus, composingSource } from "./live-preview"
import { newline } from "./commands"

const state = (doc: string, pos = doc.length, focus = false) => EditorState.create({ doc, selection: { anchor: pos }, extensions: [markdown(), livePreview, history()] }).update({ effects: sourceFocus.of(focus) }).state
const hidden = (s: EditorState) => {
  const out: string[] = []
  s.field(previewField).between(0, s.doc.length, (a, b, d) => { if (d.spec.hiddenSyntax) out.push(s.sliceDoc(a, b)) })
  return out
}
const classes = (s: EditorState) => {
  const out: string[] = []
  s.field(previewField).between(0, s.doc.length, (_a, _b, d) => { if (d.spec.class) out.push(d.spec.class) })
  return out.join(" ")
}

const CASES = ["", "plain\n", "123**qwe**", "*a* __b__ ~~c~~", "snake_case", "`a` and ``b ` c``", "# Heading\n## Next", "> quote\n> > nested", "- a\n  - b\n- [x] task", "1. a\n2. b", "[label](https://example.com \"title\")", "![image](https://example.com/x)", "\\*escaped\\*", "<script>alert(1)</script>", "---", "| a | b |\n|---|---|\n| c | d |", "```ts\nconst x = 1\n```\nafter", "~~~\n```\n~~~", "````\n```\n````", "```\nunclosed", "```\n```", "中文 **加粗** 👍🏽 👨‍👩‍👧‍👦", "x".repeat(20000)]

describe("live preview", () => {
  for (const doc of CASES) test(`source fidelity: ${JSON.stringify(doc.slice(0, 35))}`, () => {
    for (const focus of [true, false]) {
      let s = state(doc, 0, focus)
      expect(s.doc.toString()).toBe(doc)
      s = s.update({ selection: EditorSelection.cursor(doc.length) }).state
      expect(s.doc.toString()).toBe(doc)
    }
  })
  test("inactive emphasis hides both markers and keeps real strong styling", () => {
    const s = state("123**qwe**\nafter", 15, true)
    expect(hidden(s)).toEqual(["**", "**"])
    expect(classes(s)).toContain("cm-md-strong")
  })
  test("adjacent, inside, and crossing selections reveal both markers; blur collapses again", () => {
    for (const pos of [3, 5, 7, 9]) expect(hidden(state("123**qwe**", pos, true))).toEqual([])
    let s = state("123**qwe**", 0, true)
    s = s.update({ selection: EditorSelection.range(0, 9) }).state
    expect(hidden(s)).toEqual([])
    s = s.update({ effects: sourceFocus.of(false) }).state
    expect(hidden(s)).toEqual(["**", "**"])
  })
  test("completed fences collapse their rows, but not the code body or its frame", () => {
    const doc = "```ts\nconst a = 1\n```\nafter"
    expect(hidden(state(doc, doc.length, true))).toEqual(["```ts\n", "\n```"])
    expect(classes(state(doc))).toContain("cm-md-code-first cm-md-code-last")
    expect(hidden(state(doc, 12, true))).toEqual([])
  })
  test("unclosed and empty fences remain accessible source", () => {
    expect(hidden(state("```ts\ncode"))).toEqual([])
    expect(hidden(state("```\n```"))).toEqual([])
  })
  test("link label stays text, its whole destination suffix is one hidden range", () => {
    expect(hidden(state('[label](https://x.y "title")'))).toEqual(["[", '](https://x.y "title")'])
  })
  test("images and HTML never turn into executable/rendered draft content", () => {
    expect(hidden(state("![image](https://x.y)"))).toEqual([])
    expect(hidden(state("<img src=x onerror=alert(1)>"))).toEqual([])
  })
  test("composition maps existing decorations, postponing structural changes until it ends", () => {
    let s = state("plain", 5, true).update({ effects: composingSource.of(true) }).state
    s = s.update({ changes: { from: 0, to: 5, insert: "**bold**" } }).state
    expect(hidden(s)).toEqual([])
    s = s.update({ effects: [composingSource.of(false), sourceFocus.of(false)] }).state
    expect(hidden(s)).toEqual(["**", "**"])
  })
})

function enter(doc: string) {
  let s = state(doc)
  const target = { get state() { return s }, dispatch: (tr: any) => { s = tr.state } }
  expect(newline(target)).toBe(true)
  return { get state() { return s }, target }
}

describe("Markdown commands", () => {
  for (const [before, after] of [["- item", "- item\n- "], ["1. item", "1. item\n2. "], ["- [x] done", "- [x] done\n- [ ] "], ["- item\n- ", "- item\n"], ["> quote", "> quote\n> "], ["```ts", "```ts\n\n```"], ["~~~", "~~~\n\n~~~"], ["plain", "plain\n"]]) {
    test(`newline: ${JSON.stringify(before)}`, () => expect(enter(before).state.doc.toString()).toBe(after))
  }
  test("container prefixes are never repeated as code indentation", () => {
    const list = enter("- ```ts").state.doc.toString()
    expect(list).not.toContain("\n- ")
    expect(list).toBe("- ```ts\n  ")
    expect(enter("> ```ts").state.doc.toString()).not.toContain("\n> \n> ```")
  })
  test("auto fence is one undoable transaction with caret in the body", () => {
    const e = enter("```ts")
    expect(e.state.selection.main.head).toBe(6)
    expect(undo(e.target)).toBe(true)
    expect(e.state.doc.toString()).toBe("```ts")
  })
  test("code context uses the syntax tree including fenced language regions", () => {
    expect(inCode(state("```ts\nconst a=1\n```", 12))).toBe(true)
    expect(inCode(state("plain"))).toBe(false)
  })
})
