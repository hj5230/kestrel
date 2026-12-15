// Imperative composer hooks for quoting from transcript selections and restoring cancelled queued messages with undo intact.
import { useEffect } from "preact/hooks"
import type { RefObject } from "preact"
import type { EditorView } from "@codemirror/view"
import type { CancelledQueuedMessage } from "@shared/protocol"
import type { StagedFile } from "@/lib/api"
import { t } from "@/lib/i18n"
import { replaceText } from "./editor"
import { insertQuote } from "./quote-command"
import type { Attachment } from "./use-attachments"

export function useComposerRefs(opts: {
  editor: RefObject<EditorView | null>
  quoteRef?: RefObject<((text: string) => void) | null>
  restoreRef?: RefObject<((msg: CancelledQueuedMessage) => void) | null>
  appendAttachments: (incoming: { images: Attachment[]; files: StagedFile[] }) => void
  onRestoredText: (text: string) => void
}) {
  useEffect(() => {
    const ref = opts.quoteRef
    if (!ref) return
    const handler = (raw: string) => { if (opts.editor.current) { insertQuote(opts.editor.current, raw); opts.editor.current.focus() } }
    ref.current = handler
    return () => { if (ref.current === handler) ref.current = null }
  }, [opts.quoteRef])

  useEffect(() => {
    const ref = opts.restoreRef
    if (!ref) return
    const handler = (msg: CancelledQueuedMessage) => {
      opts.appendAttachments({
        images: msg.images.map((img) => ({ data: img.data, mimeType: img.mimeType, name: t("common.image") })),
        files: msg.files.map((stored) => ({ name: stored.name, size: stored.size, stored })),
      })
      if (msg.text && opts.editor.current) {
        replaceText(opts.editor.current, msg.text, msg.text.length, true, true)
        opts.onRestoredText(msg.text)
      }
      opts.editor.current?.focus()
    }
    ref.current = handler
    return () => { if (ref.current === handler) ref.current = null }
  }, [opts.restoreRef])
}
