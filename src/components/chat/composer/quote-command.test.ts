import { describe, expect, test } from "bun:test"
import { EditorSelection, EditorState } from "@codemirror/state"
import { history, undo } from "@codemirror/commands"
import { syntaxTree } from "@codemirror/language"
import { markdown } from "./markdown"
import { insertQuote } from "./quote-command"

function run(doc: string, pos: number, quote: string) {
  let state = EditorState.create({ doc, selection: EditorSelection.cursor(pos), extensions: [markdown(), history()] })
  const target = { get state() { return state }, dispatch: (tr: any) => { state = tr.state } }
  expect(insertQuote(target, quote)).toBe(true)
  return {
    get state() { return state },
    get doc() { return state.doc.toString() },
    get caret() { return state.selection.main.head },
    undo() { expect(undo(target)).toBe(true); return this },
  }
}

describe("quote insertion command", () => {
  test("inserts blockquote into empty editor and leaves caret outside the quote", () => {
    const r = run("", 0, "Minoxidil")
    expect(r.doc).toBe("> Minoxidil\n\n")
    expect(r.caret).toBe(r.doc.length)

    // Typing after the caret must parse as a Paragraph outside the Blockquote.
    const typed = r.state.update({ changes: { from: r.caret, insert: "what is this?" } }).state
    let insideQuote = false
    for (let n = syntaxTree(typed).resolveInner(typed.doc.length, -1); n; n = n.parent!) {
      if (n.name === "Blockquote") insideQuote = true
    }
    expect(insideQuote).toBe(false)
  })

  test("preserves multi-line and multi-paragraph quoted text and supports single-step undo", () => {
    const r = run("See below", 9, "line 1\n\nline 2")
    expect(r.doc).toBe("See below\n\n> line 1\n>\n> line 2\n\n")
    expect(r.caret).toBe(r.doc.length)
    r.undo()
    expect(r.doc).toBe("See below")
  })

  test("escapes fenced code block when caret is inside it", () => {
    const doc = "```ts\nconst x = 1\n```"
    const r = run(doc, 12, "important note")
    expect(r.doc).toBe("```ts\nconst x = 1\n```\n\n> important note\n\n")
    expect(r.caret).toBe(r.doc.length)
  })

  test("escapes GFM table when caret is inside a cell", () => {
    const doc = "| a | b |\n|---|---|\n| 1 | 2 |"
    const r = run(doc, 22, "row comment")
    expect(r.doc).toBe("| a | b |\n|---|---|\n| 1 | 2 |\n\n> row comment\n\n")
  })

  test("escapes inline formatting, links, headings, lists, and existing blockquotes", () => {
    expect(run("**bold text**", 5, "q").doc).toBe("**bold text**\n\n> q\n\n")
    expect(run("[docs](https://example.com)", 3, "q").doc).toBe("[docs](https://example.com)\n\n> q\n\n")
    expect(run("use `foo` here", 6, "q").doc).toBe("use `foo`\n\n> q\n\n here")
    expect(run("## Heading", 5, "q").doc).toBe("## Heading\n\n> q\n\n")
    expect(run("- one\n- two", 3, "q").doc).toBe("- one\n- two\n\n> q\n\n")
    expect(run("> first quote", 5, "second").doc).toBe("> first quote\n\n> second\n\n")
  })

  test("inserts before an element when caret is at its start, and right at caret in plain prose", () => {
    expect(run("```ts\nx\n```", 0, "before").doc).toBe("> before\n\n```ts\nx\n```")
    expect(run("hello world", 5, "mid").doc).toBe("hello\n\n> mid\n\n world")
  })
})
