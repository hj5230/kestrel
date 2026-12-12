import { describe, expect, test } from "bun:test"
import { EditorSelection, EditorState, type StateCommand } from "@codemirror/state"
import { history, undo } from "@codemirror/commands"
import {
  insertCodeBlock,
  insertLink,
  insertTable,
  toggleBold,
  toggleBulletList,
  toggleHeading,
  toggleInlineCode,
  toggleItalic,
  toggleOrderedList,
  toggleQuote,
  toggleStrike,
  toggleTaskList,
} from "./md-commands"

function run(doc: string, from: number, to: number, cmd: StateCommand) {
  let state = EditorState.create({ doc, selection: EditorSelection.range(from, to), extensions: [history()] })
  const target = { get state() { return state }, dispatch: (tr: any) => { state = tr.state } }
  expect(cmd(target)).toBe(true)
  return {
    get doc() { return state.doc.toString() },
    get from() { return state.selection.main.from },
    get to() { return state.selection.main.to },
    run(next: StateCommand) { expect(next(target)).toBe(true); return this },
    undo() { expect(undo(target)).toBe(true); return this },
  }
}

describe("Markdown toolbar commands", () => {
  test("bold, italic, strike, and inline code wrap, unwrap, and undo cleanly", () => {
    const b = run("hello world", 6, 11, toggleBold)
    expect(b.doc).toBe("hello **world**")
    expect(b.from).toBe(8)
    expect(b.to).toBe(13)
    b.run(toggleBold)
    expect(b.doc).toBe("hello world")
    b.undo()
    expect(b.doc).toBe("hello **world**")

    // Italic inside bold does not strip bold markers.
    const i = run("**world**", 2, 7, toggleItalic)
    expect(i.doc).toBe("***world***")
    i.run(toggleItalic)
    expect(i.doc).toBe("**world**")

    expect(run("old", 0, 3, toggleStrike).doc).toBe("~~old~~")
    expect(run("foo", 0, 3, toggleInlineCode).doc).toBe("`foo`")
    const empty = run("", 0, 0, toggleBold)
    expect(empty.doc).toBe("****")
    expect(empty.from).toBe(2)
  })

  test("heading, lists, and quote toggle per selected line", () => {
    const h = run("Title", 0, 0, toggleHeading)
    expect(h.doc).toBe("## Title")
    h.run(toggleHeading)
    expect(h.doc).toBe("### Title")
    h.run(toggleHeading)
    expect(h.doc).toBe("Title")

    const ul = run("a\nb", 0, 3, toggleBulletList)
    expect(ul.doc).toBe("- a\n- b")
    ul.run(toggleOrderedList)
    expect(ul.doc).toBe("1. a\n2. b")
    ul.run(toggleTaskList)
    expect(ul.doc).toBe("- [ ] a\n- [ ] b")
    ul.run(toggleTaskList)
    expect(ul.doc).toBe("a\nb")

    const q = run("note", 0, 4, toggleQuote)
    expect(q.doc).toBe("> note")
    q.run(toggleQuote)
    expect(q.doc).toBe("note")
  })

  test("code block, link, and table place selection for immediate typing", () => {
    const code = run("const x = 1", 0, 11, insertCodeBlock)
    expect(code.doc).toBe("```\nconst x = 1\n```")

    const urlLink = run("https://example.com", 0, 19, insertLink)
    expect(urlLink.doc).toBe("[](https://example.com)")
    expect(urlLink.from).toBe(1)

    const textLink = run("docs", 0, 4, insertLink)
    expect(textLink.doc).toBe("[docs](https://)")
    expect(textLink.doc.slice(textLink.from, textLink.to)).toBe("https://")

    const tbl = run("", 0, 0, insertTable)
    expect(tbl.doc).toBe("| Column 1 | Column 2 |\n| --- | --- |\n|  |  |")
    expect(tbl.doc.slice(tbl.from, tbl.to)).toBe("Column 1")
  })
})
