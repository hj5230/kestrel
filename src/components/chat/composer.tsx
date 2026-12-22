// The message input: a Markdown editor with completions, pending attachments, send and stop inside the box,
// and a toolbar under it (add, then whatever the page puts there: permission mode, model). The pieces live
// in composer/; this wires them together and owns sending.
import { useEffect, useRef, useState } from "preact/hooks"
import type { ComponentChildren, RefObject } from "preact"
import { toast } from "sonner"
import type { CancelledQueuedMessage } from "@shared/protocol"
import type { StagedFile } from "@/lib/api"
import { settings } from "@/lib/application/state"
import { isMobileApp, isTouch } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { AddMenu } from "./composer/add-menu"
import { AttachmentStrip } from "./composer/attachment-strip"
import { CompletionMenu, useCompletions, type MenuItem } from "./composer/completions"
import { Editor, replaceText } from "./composer/editor"
import { ExpandButton, composerGutter, useMultiline } from "./composer/expand-button"
import { handleComposerKey } from "./composer/keys"
import { MdToolbar } from "./composer/md-toolbar"
import { SendButtons } from "./composer/send-buttons"
import { SuggestionCue, useSuggestionCue } from "./composer/suggestion-cue"
import { useAttachments, type Attachment } from "./composer/use-attachments"
import type { EditInput } from "./composer/edit-input"
import { useComposerRefs } from "./composer/use-composer-refs"
import type { EditorView } from "@codemirror/view"
import { useDraft } from "./composer/use-draft"

export type { Attachment } from "./composer/use-attachments"

export interface ComposerProps {
  cwd: string
  running?: boolean
  disabled?: boolean
  onSubmit: (text: string, images: Attachment[], files: StagedFile[], mode?: "steer" | "followUp") => Promise<boolean | void> | boolean | void
  onAbort?: () => void
  onBuiltin?: (name: string, args: string) => boolean
  /** Where this task runs. Omitted once a session has messages, since the folder is fixed by then. */
  folder?: { value: string; onChange: (v: string) => void }
  /** Sits next to the add button. The permission mode. */
  toolbarStart?: ComponentChildren
  /** Sits at the far end of the toolbar. The model and its reasoning effort. */
  toolbarEnd?: ComponentChildren
  draftKey?: string
  history?: string[]
  /** Ranked next-prompt suggestions shown as a gray cue when the editor is empty. */
  suggestions?: string[]
  placeholder?: string
  autoFocus?: boolean
  footer?: ComponentChildren
  initial?: EditInput | null
  menuBelow?: boolean
  /** The selected model reads images. Off: pictures can't be attached, and pasted or dropped ones are refused. */
  vision?: boolean
  /** Imperative quote handler so Quote taps insert and focus synchronously inside iOS user gestures. */
  quoteRef?: RefObject<((text: string) => void) | null>
  /** Restores a cancelled queued/interject message (text + attachments) as an isolated undoable CM6 edit. */
  restoreRef?: RefObject<((msg: CancelledQueuedMessage) => void) | null>
}

export function Composer(props: ComposerProps) {
  const { cwd, running, disabled, onSubmit, onAbort, onBuiltin, folder, draftKey, history = [], vision = true } = props
  const { text, setText, persist, clear } = useDraft(draftKey)
  const att = useAttachments(vision)
  const [docEmpty, setDocEmpty] = useState(() => text.length === 0)
  const [caret, setCaret] = useState(0)
  const [historyIndex, setHistoryIndex] = useState(-1)
  const [dragging, setDragging] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const editor = useRef<EditorView | null>(null)
  const toolbarImageInput = useRef<HTMLInputElement>(null)
  const sendKey = settings.value?.sendKey ?? "enter"
  const menu = useCompletions(cwd, text, caret)
  const { stageRef, multiline } = useMultiline(isTouch, expanded)
  const hasAttachments = att.images.length > 0 || att.files.length > 0

  const setExpand = (next: boolean) => {
    setExpanded(next)
    requestAnimationFrame(() => editor.current?.focus())
  }

  useComposerRefs({
    editor,
    quoteRef: props.quoteRef,
    restoreRef: props.restoreRef,
    appendAttachments: att.append,
    onRestoredText: (value) => { setText(value); persist(value); setCaret(value.length); setDocEmpty(value.length === 0) },
  })

  const cue = useSuggestionCue({
    suggestions: props.suggestions, docEmpty, text, hasAttachments, menuOpen: menu.open,
    running, disabled, expanded, editor, stageRef,
    onAccept: (value) => { setText(value); persist(value); setHistoryIndex(-1); setCaret(value.length); setDocEmpty(false) },
  })

  const syncEditor = (value: string, pos?: number, undoable = false) => {
    if (editor.current) replaceText(editor.current, value, pos, undoable)
    setDocEmpty(value.length === 0)
    if (pos !== undefined) setCaret(pos)
  }

  const placeCaret = (pos: number, value: string, undoable = false) => {
    const view = editor.current
    if (!view) return
    replaceText(view, value, pos, undoable)
    view.focus()
    setDocEmpty(value.length === 0)
    setCaret(pos)
  }

  useEffect(() => {
    if (!props.initial) return
    att.restore({ images: props.initial.images, files: props.initial.files })
    setText(props.initial.text)
    placeCaret(props.initial.text.length, props.initial.text)
  }, [props.initial?.nonce])

  // On touch devices focusing pops the keyboard over the conversation; let the user tap in.
  useEffect(() => {
    if (props.autoFocus && !isTouch) editor.current?.focus()
  }, [props.autoFocus])

  const pick = (item: MenuItem) => {
    const next = menu.apply(item)
    setText(next.text)
    placeCaret(next.caret, next.text, true)
  }

  const submitting = useRef(false)
  const submit = async (mode?: "steer" | "followUp") => {
    const current = editor.current?.state.doc.toString() ?? text
    const value = current.trim()
    if ((!value && !hasAttachments) || disabled || submitting.current || att.converting > 0) return
    const builtin = /^\/(\S+)\s*([\s\S]*)$/.exec(value)
    const clearAll = () => { clear(); syncEditor("", 0); setExpanded(false) }
    if (builtin && onBuiltin?.(builtin[1], builtin[2])) return clearAll()
    submitting.current = true
    const previous = current
    const taken = att.take()
    clearAll()
    setHistoryIndex(-1)
    const restore = () => { setText(previous); persist(previous); syncEditor(previous, previous.length); att.restore(taken) }
    try {
      if ((await onSubmit(value, taken.images, taken.files, mode)) === false) restore()
    } catch (e: any) {
      toast.error(e?.message ?? String(e))
      restore()
    } finally {
      submitting.current = false
    }
  }

  const onKeyDown = (e: KeyboardEvent, view: EditorView) =>
    handleComposerKey(e, view, {
      menu: { open: menu.open, items: menu.items, index: menu.index, setIndex: menu.setIndex, pick, dismiss: menu.dismiss },
      cue: { active: cue.visible, total: cue.total, accept: cue.accept, cycle: cue.cycle, dismiss: cue.dismiss },
      running, onAbort, expanded, onCollapse: () => setExpand(false), history, historyIndex, setHistoryIndex,
      setText: (value) => { setText(value); setDocEmpty(value.length === 0); replaceText(view, value, 0) },
      sendKey, touch: isTouch, submit,
    })

  const canSend = (text.trim().length > 0 || hasAttachments) && !disabled && att.converting === 0
  const gutter = composerGutter({ expanded, touch: isTouch, multiline, running, canSend })

  return (
    <div data-composer-expanded={expanded ? (isTouch ? "fullscreen" : "full-height") : undefined} className="relative">
      {menu.open && <CompletionMenu items={menu.items} index={menu.index} below={props.menuBelow && !expanded} onHover={menu.setIndex} onPick={pick} />}
      <AttachmentStrip
        images={att.images} files={att.files} converting={att.converting}
        onRemoveImage={att.removeImage} onRemoveFile={att.removeFile}
        className={expanded && isTouch ? "flex shrink-0 flex-wrap gap-2 px-3 pt-2 pb-1" : "flex shrink-0 flex-wrap gap-2 px-1 pb-2"}
      />
      <div
        className={cn(
          "border bg-card shadow-sm transition-[border-color,box-shadow] focus-within:border-ring/60 focus-within:shadow-md",
          expanded && isTouch ? "flex min-h-0 flex-1 flex-col rounded-none border-0 bg-background shadow-none focus-within:shadow-none" : "rounded-2xl",
          expanded && !isTouch && "flex min-h-0 flex-1 flex-col overflow-hidden",
          dragging && "border-primary ring-4 ring-primary/15",
        )}
        onDragOver={(e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setDragging(true) } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault(); setDragging(false)
          if (!e.dataTransfer?.files) return
          att.addImages(e.dataTransfer.files)
          if (!isMobileApp) att.addFiles(e.dataTransfer.files)
        }}
      >
        {expanded && !isTouch && <MdToolbar editor={editor} vision={vision} onPickImage={() => toolbarImageInput.current?.click()} />}
        <div
          ref={stageRef}
          data-composer-stage
          data-stacked={gutter.showExpand ? "true" : "false"}
          className={cn("relative", expanded && "flex min-h-0 flex-1 flex-col")}
          style={{ "--composer-pad-r": `${gutter.padRight}px` } as any}
        >
          <Editor
            editor={editor}
            initialText={text}
            placeholder={props.placeholder}
            onText={(value, pos) => { setText(value); setHistoryIndex(-1); setCaret(pos); menu.reset() }}
            onCaret={setCaret}
            onEmptyChange={setDocEmpty}
            onKeyDown={onKeyDown}
            onPasteImages={att.addImages}
          />
          <SuggestionCue state={cue} />
          <ExpandButton visible={gutter.showExpand} expanded={expanded} onToggle={() => setExpand(!expanded)} />
          <div className="composer-actions" data-stacked={gutter.showExpand ? "true" : "false"}>
            <SendButtons running={running} canSend={canSend} preparing={att.converting > 0} sendKey={sendKey} onSend={() => submit()} onStop={onAbort} />
          </div>
        </div>
      </div>
      <div
        data-slot="composer-toolbar"
        className={cn(
          "flex min-w-0 shrink-0 items-center gap-0.5 px-2 pointer-coarse:pr-2 pointer-coarse:pl-[2px]",
          expanded && isTouch && "border-t py-1.5",
          expanded && !isTouch && "pt-1.5",
        )}
      >
        <AddMenu vision={vision} folder={folder} onImages={att.addImages} onFiles={att.addFiles} onStage={att.stage} />
        {props.toolbarStart}
        <div className="min-w-2 flex-1" />
        {props.toolbarEnd}
      </div>
      {!expanded && props.footer}
      <input
        ref={toolbarImageInput}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.currentTarget.files) att.addImages(e.currentTarget.files)
          e.currentTarget.value = ""
        }}
      />
    </div>
  )
}
