// Gray predicted next-prompt cue inside an empty composer:
// - Initial appearance reuses the body LLM streaming reveal (`useTextReveal`).
// - Up/Down cycling reuses the interruptible WAAPI vertical roll (`FlipLabel` physics).
// - Tab accept inserts into CodeMirror with staggered left-to-right reveal decorations.
import type { RefObject } from "preact"
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks"
import type { EditorView } from "@codemirror/view"
import { useTextReveal } from "@/hooks/use-text-reveal"
import { isTouch } from "@/lib/platform"
import { acceptSuggestionText } from "./editor"

const FLIP_IN_MS = 440
const FLIP_OUT_MS = 360
const EASE_IN = "cubic-bezier(0.16, 1, 0.3, 1)"
const EASE_OUT = "cubic-bezier(0.32, 0, 0.2, 1)"

export interface SuggestionCueOptions {
  suggestions?: string[]
  docEmpty: boolean
  text: string
  hasAttachments: boolean
  menuOpen: boolean
  running?: boolean
  disabled?: boolean
  expanded?: boolean
  editor: RefObject<EditorView | null>
  onAccept: (value: string) => void
}

export interface SuggestionCueState {
  visible: boolean
  batchKey: string
  current: string
  index: number
  total: number
  dir: 1 | -1
  accept: () => void
  cycle: (dir: 1 | -1) => void
  dismiss: () => void
}

interface SelectionState {
  key: string
  index: number
  dir: 1 | -1
  dismissed: boolean
}

export function useSuggestionCue(opts: SuggestionCueOptions): SuggestionCueState {
  const list = opts.suggestions ?? []
  const batchKey = list.join("\u0001")
  const [sel, setSel] = useState<SelectionState>({ key: batchKey, index: 0, dir: 1, dismissed: false })

  const active = sel.key === batchKey ? sel : { key: batchKey, index: 0, dir: 1 as const, dismissed: false }
  useEffect(() => {
    if (sel.key !== batchKey) setSel({ key: batchKey, index: 0, dir: 1, dismissed: false })
  }, [batchKey, sel.key])

  const total = list.length
  const safeIndex = total > 0 ? Math.min(active.index, total - 1) : 0
  const current = total > 0 ? list[safeIndex] : ""
  const visible =
    total > 0 &&
    !active.dismissed &&
    opts.docEmpty &&
    opts.text.length === 0 &&
    !opts.hasAttachments &&
    !opts.menuOpen &&
    !opts.running &&
    !opts.disabled &&
    !opts.expanded

  const cycle = (dir: 1 | -1) => {
    if (total <= 1) return
    setSel((prev) => {
      const base = prev.key === batchKey ? prev : { key: batchKey, index: 0, dir: 1 as const, dismissed: false }
      return { key: batchKey, index: (base.index + dir + total) % total, dir, dismissed: false }
    })
  }

  const accept = () => {
    if (!current) return
    const view = opts.editor.current
    if (view) acceptSuggestionText(view, current)
    opts.onAccept(current)
  }

  const dismiss = () => setSel({ key: batchKey, index: safeIndex, dir: active.dir, dismissed: true })

  return { visible, batchKey, current, index: safeIndex, total, dir: active.dir, accept, cycle, dismiss }
}

function InitialCueReveal({ text }: { text: string }) {
  const ref = useTextReveal(true)
  return (
    <div ref={ref} className="block truncate">
      {text}
    </div>
  )
}

interface CueFlip {
  batchKey: string
  curr: string
  prev: string | null
  rev: number
  dir: 1 | -1
  snap: { fromTransform: string; fromOpacity: number } | null
}

function CueStage({ state }: { state: SuggestionCueState }) {
  const { batchKey, current, index, total, dir, accept, cycle } = state
  const outRef = useRef<HTMLSpanElement>(null)
  const inRef = useRef<HTMLSpanElement>(null)
  const animsRef = useRef<Animation[]>([])
  const [flip, setFlip] = useState<CueFlip>({ batchKey, curr: current, prev: null, rev: 0, dir: 1, snap: null })

  const cancelAnims = () => {
    for (const a of animsRef.current) a.cancel()
    animsRef.current = []
  }

  useEffect(() => cancelAnims, [])

  useLayoutEffect(() => {
    if (batchKey !== flip.batchKey) {
      cancelAnims()
      setFlip({ batchKey, curr: current, prev: null, rev: 0, dir: 1, snap: null })
      return
    }
    if (current === flip.curr) return
    const inEl = inRef.current
    let fromTransform = "translate3d(0, 0, 0)"
    let fromOpacity = 1
    if (inEl && typeof getComputedStyle === "function") {
      const cs = getComputedStyle(inEl)
      if (cs.transform && cs.transform !== "none") fromTransform = cs.transform
      const op = Number(cs.opacity)
      if (Number.isFinite(op)) fromOpacity = op
    }
    cancelAnims()
    setFlip((s) => ({
      batchKey,
      curr: current,
      prev: s.curr,
      rev: s.rev + 1,
      dir,
      snap: { fromTransform, fromOpacity },
    }))
  }, [batchKey, current, dir, flip.batchKey, flip.curr])

  useLayoutEffect(() => {
    if (flip.rev === 0 || !flip.snap) return
    const inEl = inRef.current
    const outEl = outRef.current
    const reduced =
      !inEl ||
      typeof inEl.animate !== "function" ||
      (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)

    if (reduced) {
      setFlip((s) => (s.prev !== null ? { ...s, prev: null, snap: null } : s))
      return
    }

    const { fromTransform, fromOpacity } = flip.snap
    const outY = flip.dir > 0 ? "-100%" : "100%"
    const inY = flip.dir > 0 ? "100%" : "-100%"
    const active: Animation[] = []

    if (outEl) {
      active.push(
        outEl.animate(
          [
            { opacity: fromOpacity, transform: fromTransform },
            { opacity: 0, transform: `translate3d(0, ${outY}, 0)` },
          ],
          { duration: FLIP_OUT_MS, easing: EASE_OUT, fill: "forwards" },
        ),
      )
    }

    const rev = flip.rev
    const inAnim = inEl.animate(
      [
        { opacity: 0, transform: `translate3d(0, ${inY}, 0)` },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      { duration: FLIP_IN_MS, easing: EASE_IN },
    )
    inAnim.onfinish = () => {
      setFlip((s) => (s.rev === rev && s.prev !== null ? { ...s, prev: null, snap: null } : s))
    }
    active.push(inAnim)
    animsRef.current = active
  }, [flip.rev])

  return (
    <div aria-hidden="true" data-slot="composer-cue" className="composer-cue">
      <div className="composer-cue-viewport">
        {flip.prev !== null && (
          <span ref={outRef} key={`out-${flip.rev}`} className="composer-cue-out">
            {flip.prev}
          </span>
        )}
        <span ref={inRef} key={`in-${flip.batchKey}-${flip.rev}`} className="composer-cue-in">
          {flip.rev === 0 ? <InitialCueReveal text={flip.curr} /> : <span className="block truncate">{flip.curr}</span>}
        </span>
      </div>
      <div className="composer-cue-meta">
        {total > 1 &&
          (isTouch ? (
            <button
              type="button"
              tabIndex={-1}
              className="composer-cue-chip pointer-events-auto"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                cycle(1)
              }}
            >
              {index + 1}/{total}
            </button>
          ) : (
            <span className="composer-cue-count">
              ↑↓ {index + 1}/{total}
            </span>
          ))}
        {isTouch ? (
          <button
            type="button"
            tabIndex={-1}
            className="composer-cue-chip pointer-events-auto"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation()
              accept()
            }}
          >
            Tab
          </button>
        ) : (
          <kbd className="composer-cue-kbd">Tab</kbd>
        )}
      </div>
    </div>
  )
}

export function SuggestionCue({ state }: { state: SuggestionCueState }) {
  if (!state.visible) return null
  return <CueStage state={state} />
}
