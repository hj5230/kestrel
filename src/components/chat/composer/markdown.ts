// Official CM6 Markdown/GFM parsing, lazy fenced-language loading and syntax colors. No regex source model.
import { markdown as markdownSupport } from "@codemirror/lang-markdown"
import { languages } from "@codemirror/language-data"
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language"
import { tags } from "@lezer/highlight"
import { GFM } from "@lezer/markdown"
import type { EditorState } from "@codemirror/state"

export const markdown = () => markdownSupport({ codeLanguages: languages, extensions: GFM, addKeymap: false, completeHTMLTags: false, pasteURLAsLink: false })

export function inCode(state: EditorState): boolean {
  for (let n = syntaxTree(state).resolveInner(state.selection.main.head, -1); n; n = n.parent!) {
    if (n.name === "FencedCode" || n.name === "CodeBlock" || n.name === "InlineCode") return true
  }
  return false
}

export const codeColors = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.typeName, tags.modifier], color: "var(--hl-keyword)" },
  { tag: [tags.string, tags.regexp], color: "var(--hl-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--hl-number)" },
  { tag: [tags.comment, tags.meta], color: "var(--hl-comment)" },
  { tag: [tags.function(tags.variableName), tags.className], color: "var(--hl-title)" },
  { tag: [tags.propertyName, tags.attributeName], color: "var(--hl-attr)" },
]))
