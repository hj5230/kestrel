// One CM6 view per mount, never rebuilt on typing. Preact owns the surrounding form; CM6 owns the document,
// DOM, selection, undo and composition. External replacements are explicit, not a controlled-DOM rerender.
import { useLayoutEffect, useRef } from "preact/hooks"
import type { RefObject } from "preact"
import { Annotation, Compartment, EditorSelection, EditorState, Prec, Transaction } from "@codemirror/state"
import { drawSelection, EditorView, keymap, placeholder as hint } from "@codemirror/view"
import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands"
import { deleteMarkupBackward } from "@codemirror/lang-markdown"
import { indentUnit } from "@codemirror/language"
import { t } from "@/lib/i18n"
import { logger } from "@/lib/log"
import { markdown, codeColors } from "./markdown"
import { livePreview, composingSource } from "./live-preview"
import { createCompositionSync } from "./composition-sync"
import { newline } from "./commands"
import { mdFormatKeymap } from "./md-commands"
import { isImageFile } from "./use-attachments"

const external = Annotation.define<boolean>()

/** Smallest replacement keeps unchanged text/selection mapped; never dispatch a full document on each render. */
export function replaceText(view: EditorView, text: string, caret?: number, undoable = false, isolate = false) {
  const old = view.state.doc.toString()
  if (old === text && caret === undefined) return
  let from = 0, a = old.length, b = text.length
  while (from < a && from < b && old[from] === text[from]) from++
  while (a > from && b > from && old[a - 1] === text[b - 1]) { a--; b-- }
  view.dispatch({
    changes: { from, to: a, insert: text.slice(from, b) },
    selection: caret === undefined ? undefined : EditorSelection.cursor(Math.min(caret, text.length)),
    annotations: [external.of(true), Transaction.addToHistory.of(undoable), ...(isolate ? [isolateHistory.of("full")] : [])],
  })
}

interface Props {
  editor: RefObject<EditorView | null>
  /** Seed text on mount only. Subsequent external updates must call `replaceText` explicitly. */
  initialText: string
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
    let view!: EditorView
    const comp = createCompositionSync({
      get composing() { return view.composing },
      get compositionStarted() { return view.compositionStarted },
      get doc() { return view.state.doc.toString() },
      get head() { return view.state.selection.main.head },
      setComposing: (active) => view.dispatch({ effects: composingSource.of(active) }),
      onText: (value, head) => latest.current.onText(value, head),
      onCaret: (head) => latest.current.onCaret(head),
    }, latest.current.initialText)
    view = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: latest.current.initialText, extensions: [
        markdown(), codeColors, livePreview, history(), drawSelection(), EditorView.lineWrapping,
        indentUnit.of("  "), placeholderConfig.current.of(hint(label)),
        EditorView.contentAttributes.of({ "aria-label": label, "data-slot": "composer-input", spellcheck: "false", autocapitalize: "sentences" }),
        EditorView.exceptionSink.of((error) => logger("composer").error("editor extension failed", { error })),
        Prec.highest(EditorView.domEventHandlers({
          keydown: (event, editor) => latest.current.onKeyDown(event, editor),
          compositionstart: () => { comp.onStart(); return false },
          compositionend: () => { comp.onEnd(); return false },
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
        keymap.of([{ key: "Backspace", run: deleteMarkupBackward }, ...mdFormatKeymap, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          comp.onUpdate(update.docChanged, update.selectionSet, update.transactions.some((tr) => tr.annotation(external)))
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
      comp.dispose()
      view.contentDOM.removeEventListener("keydown", compositionKey, true)
      props.editor.current = null
      view.destroy()
    }
  }, [])
  useLayoutEffect(() => {
    props.editor.current?.dispatch({ effects: placeholderConfig.current.reconfigure(hint(label)) })
  }, [label])
  return <div ref={host} className="composer-editor min-w-0 flex-1" />
}
