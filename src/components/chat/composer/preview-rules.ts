// Presentation policy only. Lezer supplies the ranges; live-preview.ts decides when source is visible.
// Add styles here without teaching the editor a second Markdown parser.
export interface PreviewRule {
  className: string
  markers: readonly string[]
  reveal: "span" | "line"
}

export const previewRules: Readonly<Record<string, PreviewRule>> = {
  StrongEmphasis: { className: "cm-md-strong", markers: ["EmphasisMark"], reveal: "span" },
  Emphasis: { className: "cm-md-em", markers: ["EmphasisMark"], reveal: "span" },
  Strikethrough: { className: "cm-md-del", markers: ["StrikethroughMark"], reveal: "span" },
  InlineCode: { className: "cm-md-code", markers: ["CodeMark"], reveal: "span" },
  Link: { className: "cm-md-link", markers: ["LinkMark", "URL", "LinkTitle"], reveal: "span" },
  ATXHeading1: { className: "cm-md-h1", markers: ["HeaderMark"], reveal: "line" },
  ATXHeading2: { className: "cm-md-h2", markers: ["HeaderMark"], reveal: "line" },
  ATXHeading3: { className: "cm-md-h3", markers: ["HeaderMark"], reveal: "line" },
  ATXHeading4: { className: "cm-md-h4", markers: ["HeaderMark"], reveal: "line" },
  ATXHeading5: { className: "cm-md-h5", markers: ["HeaderMark"], reveal: "line" },
  ATXHeading6: { className: "cm-md-h6", markers: ["HeaderMark"], reveal: "line" },
}
