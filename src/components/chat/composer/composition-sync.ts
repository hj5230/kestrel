// Coordinates IME composition with live-preview decorations and Preact state sync without feeding
// stale Pinyin back into CM6 or clearing composition before iOS WebKit flushes the chosen candidate.

/** Strictly past CM6's 50ms post-compositionend settle window so late iOS WebKit commits are never clobbered. */
export const COMPOSITION_SETTLE_MS = 80

export interface CompositionTarget {
  readonly composing: boolean
  readonly compositionStarted: boolean
  readonly doc: string
  readonly head: number
  setComposing: (active: boolean) => void
  onText: (text: string, caret: number) => void
  onCaret: (caret: number) => void
}

export function createCompositionSync(
  target: CompositionTarget,
  initialText: string,
  schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = setTimeout,
  cancel: (id: ReturnType<typeof setTimeout>) => void = clearTimeout,
) {
  let alive = true
  let frozen = false
  let lastReported = initialText
  let endTimer: ReturnType<typeof setTimeout> | null = null

  const clearEndTimer = () => {
    if (endTimer !== null) {
      cancel(endTimer)
      endTimer = null
    }
  }

  const flush = (notifyCaret = false) => {
    if (!alive || target.compositionStarted || target.composing) return
    const doc = target.doc
    const head = target.head
    if (doc !== lastReported) {
      lastReported = doc
      target.onText(doc, head)
    } else if (notifyCaret) {
      target.onCaret(head)
    }
  }

  return {
    onStart() {
      clearEndTimer()
      if (!frozen) {
        frozen = true
        target.setComposing(true)
      }
    },
    onEnd() {
      clearEndTimer()
      // Flush text to Preact after CM6's pendingRecords microtask without dispatching into CM6.
      queueMicrotask(() => flush(true))
      endTimer = schedule(() => {
        endTimer = null
        if (!alive || target.compositionStarted || target.composing) return
        if (frozen) {
          frozen = false
          target.setComposing(false)
        }
        flush(true)
      }, COMPOSITION_SETTLE_MS)
    },
    onUpdate(docChanged: boolean, selectionSet: boolean, isExternal: boolean) {
      if (docChanged) {
        if (isExternal) {
          lastReported = target.doc
        } else if (!target.compositionStarted && !target.composing) {
          lastReported = target.doc
          target.onText(target.doc, target.head)
        }
      }
      if ((selectionSet || docChanged) && !target.compositionStarted && !target.composing) {
        target.onCaret(target.head)
      }
    },
    dispose() {
      alive = false
      clearEndTimer()
    },
  }
}

/** Tight right gutter matching actual Send button footprint + 4px clearance (paired with 2px .cm-line right padding). */
export function composerGutter(opts: {
  expanded: boolean
  touch: boolean
  multiline: boolean
  running?: boolean
  canSend: boolean
}) {
  const sendCount = Number(!!opts.running) + Number(!!(opts.running && opts.canSend)) + Number(!opts.running || opts.canSend)
  return {
    showExpand: opts.expanded || opts.multiline,
    padRight: opts.touch ? sendCount * 46 - 2 : sendCount * 34 + 6,
  }
}
