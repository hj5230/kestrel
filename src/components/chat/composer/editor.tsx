// One CM6 view per mount, never rebuilt on typing. Preact owns the surrounding form; CM6 owns the document,
// DOM, selection, undo and composition. External replacements are explicit, not a controlled-DOM rerender.
import { useLayoutEffect, useRef } from "preact/hooks"
import type { RefObject } from "preact"
import { Annotation, Compartment, EditorSelection, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, Transaction } from "@codemirror/state"
import { Decoration, type DecorationSet, drawSelection, EditorView, keymap, placeholder as hint } from "@codemirror/view"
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
const acceptRevealEffect = StateEffect.define<number>()
const clearAcceptReveal = StateEffect.define<null>()

// Matches use-text-reveal.ts (STAGGER_MS=14, STAGGER_MAX_MS=360, FLOOR=0.1, cubic-out) inside CM6 decorations.
const acceptRevealField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    if (tr.state.doc.length === 0) return Decoration.none
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(clearAcceptReveal)) return Decoration.none
      if (e.is(acceptRevealEffect)) {
        const len = Math.min(e.value, tr.state.doc.length)
        if (len <= 0) return Decoration.none
        const doc = tr.state.doc.toString()
        const group = Math.max(1, Math.ceil(len / 48))
        const spread = Math.min(360, len * 14)
        const builder = new RangeSetBuilder<Decoration>()
        for (let i = 0; i < len; ) {
          let end = Math.min(len, i + group)
          const c = doc.charCodeAt(end - 1)
          if (end < len && c >= 0xd800 && c <= 0xdbff) end++
          const delay = (spread * i) / Math.max(1, len)
          builder.add(i, end, Decoration.mark({ class: "cm-accept-reveal", attributes: { style: `animation-delay:${delay.toFixed(1)}ms` } }))
          i = end
        }
        return builder.finish()
      }
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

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

/** Inserts an accepted prediction as an isolated undoable edit with the LLM streaming reveal wave. */
export function acceptSuggestionText(view: EditorView, text: string) {
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: EditorSelection.cursor(text.length),
    effects: reduced ? [] : [acceptRevealEffect.of(text.length)],
    annotations: [external.of(true), Transaction.addToHistory.of(true), isolateHistory.of("full")],
  })
  view.focus()
  if (!reduced && text.length > 0) {
    const ms = 760 + Math.min(360, text.length * 14) + 50
    setTimeout(() => {
      if (view.dom.isConnected) view.dispatch({ effects: clearAcceptReveal.of(null) })
    }, ms)
  }
}

interface Props {
  editor: RefObject<EditorView | null>
  /** Seed text on mount only. Subsequent external updates must call `replaceText` explicitly. */
  initialText: string
  placeholder?: string
  onText: (text: string, caret: number) => void
  onCaret: (caret: number) => void
  onEmptyChange?: (empty: boolean) => void
  onKeyDown: (event: KeyboardEvent, view: EditorView) => boolean
  onPasteImages: (files: File[]) => unknown
}

export function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const placeholderConfig = useRef(new Compartment())
  const label = props.placeholder || t("composer.placeholder")
  useLayoutEffect(() => {
    let view!: EditorView
    let wasEmpty = latest.current.initialText.length === 0
    const syncEmpty = (forceNonEmpty = false) => {
      const next = !forceNonEmpty && view.state.doc.length === 0 && !view.composing && !view.compositionStarted
      if (next !== wasEmpty) {
        wasEmpty = next
        latest.current.onEmptyChange?.(next)
      }
    }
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
        markdown(), codeColors, livePreview, acceptRevealField, history(), drawSelection(), EditorView.lineWrapping,
        indentUnit.of("  "),
        placeholderConfig.current.of(latest.current.placeholder ? hint(latest.current.placeholder) : []),
        EditorView.contentAttributes.of({ "aria-label": label, "data-slot": "composer-input", spellcheck: "false", autocapitalize: "sentences" }),
        EditorView.exceptionSink.of((error) => logger("composer").error("editor extension failed", { error })),
        Prec.highest(EditorView.domEventHandlers({
          keydown: (event, editor) => latest.current.onKeyDown(event, editor),
          compositionstart: () => { syncEmpty(true); comp.onStart(); return false },
          compositionend: () => { comp.onEnd(); syncEmpty(); return false },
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
          syncEmpty()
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
    props.editor.current?.dispatch({
      effects: placeholderConfig.current.reconfigure(props.placeholder ? hint(props.placeholder) : []),
    })
  }, [props.placeholder])
  return <div ref={host} className="composer-editor min-w-0 flex-1" />
}
