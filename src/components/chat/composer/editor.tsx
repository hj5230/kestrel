// One CM6 view per mount, never rebuilt on typing. Preact owns the surrounding form; CM6 owns the document,
// DOM, selection, undo and composition. External replacements are explicit, not a controlled-DOM rerender.
import { useLayoutEffect, useRef } from "preact/hooks"
import type { RefObject } from "preact"
import { Annotation, Compartment, EditorSelection, EditorState, Prec, Transaction } from "@codemirror/state"
import { drawSelection, EditorView, keymap, placeholder as hint } from "@codemirror/view"
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { deleteMarkupBackward } from "@codemirror/lang-markdown"
import { indentUnit } from "@codemirror/language"
import { t } from "@/lib/i18n"
import { logger } from "@/lib/log"
import { markdown, codeColors } from "./markdown"
import { livePreview, composingSource } from "./live-preview"
import { newline } from "./commands"
import { isImageFile } from "./use-attachments"

const external = Annotation.define<boolean>()

/** Smallest replacement keeps unchanged text/selection mapped; never dispatch a full document on each render. */
export function replaceText(view: EditorView, text: string, caret?: number, undoable = false) {
  const old = view.state.doc.toString()
  if (old === text && caret === undefined) return
  let from = 0, a = old.length, b = text.length
  while (from < a && from < b && old[from] === text[from]) from++
  while (a > from && b > from && old[a - 1] === text[b - 1]) { a--; b-- }
  view.dispatch({
    changes: { from, to: a, insert: text.slice(from, b) },
    selection: caret === undefined ? undefined : EditorSelection.cursor(Math.min(caret, text.length)),
    annotations: [external.of(true), Transaction.addToHistory.of(undoable)],
  })
}

interface Props {
  editor: RefObject<EditorView | null>
  text: string
  placeholder?: string
  onText: (text: string, caret: number) => void
  onCaret: (caret: number) => void
  onKeyDown: (event: KeyboardEvent, view: EditorView) => boolean
  onPasteImages: (files: File[]) => unknown
}

export function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const placeholderConfig = useRef(new Compartment())
  const label = props.placeholder ?? t("composer.placeholder")
  useLayoutEffect(() => {
    let alive = true
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: latest.current.text, extensions: [
        markdown(), codeColors, livePreview, history(), drawSelection(), EditorView.lineWrapping,
        indentUnit.of("  "), placeholderConfig.current.of(hint(label)),
        EditorView.contentAttributes.of({ "aria-label": label, "data-slot": "composer-input", spellcheck: "false", autocapitalize: "sentences" }),
        EditorView.exceptionSink.of((error) => logger("composer").error("editor extension failed", { error })),
        Prec.highest(EditorView.domEventHandlers({
          keydown: (event, editor) => latest.current.onKeyDown(event, editor),
          compositionstart: (_event, editor) => { editor.dispatch({ effects: composingSource.of(true) }); return false },
          compositionend: (_event, editor) => {
            // Let CM6 finish reading the browser's composition DOM before rebuilding decorations.
            setTimeout(() => { if (alive) editor.dispatch({ effects: composingSource.of(false) }) }, 0)
            return false
          },
          paste(event) {
            const images = [...(event.clipboardData?.files ?? [])].filter(isImageFile)
            if (!images.length) return false
            event.preventDefault()
            latest.current.onPasteImages(images)
            return true
          },
        })),
        // Also catches software-keyboard newlines, which may arrive as DOM edits rather than keydown.
        EditorView.inputHandler.of((editor, _from, _to, text) => {
          if (text !== "\n" || editor.composing || _from !== editor.state.selection.main.from || _to !== editor.state.selection.main.to) return false
          return newline(editor)
        }),
        keymap.of([{ key: "Backspace", run: deleteMarkupBackward }, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((tr) => tr.annotation(external))) latest.current.onText(update.state.doc.toString(), update.state.selection.main.head)
          if (update.selectionSet || update.docChanged) latest.current.onCaret(update.state.selection.main.head)
        }),
      ] }),
    })
    // CM6 treats a handler returning true as preventDefault. A capture listener can instead skip its
    // keymaps without cancelling the browser's IME confirmation event (including Safari's keyCode 229).
    const compositionKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || view.composing) event.stopImmediatePropagation()
    }
    view.contentDOM.addEventListener("keydown", compositionKey, true)
    props.editor.current = view
    return () => {
      alive = false
      view.contentDOM.removeEventListener("keydown", compositionKey, true)
      props.editor.current = null
      view.destroy()
    }
  }, [])
  useLayoutEffect(() => {
    const view = props.editor.current
    if (view && view.state.doc.toString() !== props.text) replaceText(view, props.text)
  }, [props.text])
  useLayoutEffect(() => {
    props.editor.current?.dispatch({ effects: placeholderConfig.current.reconfigure(hint(label)) })
  }, [label])
  return <div ref={host} className="composer-editor min-w-0 flex-1" />
}
