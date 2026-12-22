// Gray predicted next-prompt cue inside an empty composer:
// - Initial appearance reuses the body LLM streaming reveal (`useTextReveal`).
// - Up/Down cycling (and vertical thumb flick on mobile) reuses the interruptible WAAPI vertical roll (`FlipLabel`).
// - Tab / mobile Fill inserts into CodeMirror with staggered left-to-right reveal decorations.
import type { RefObject } from "preact"
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks"
import { ChevronsUpDownIcon } from "lucide-react"
import type { EditorView } from "@codemirror/view"
import { useTextReveal } from "@/hooks/use-text-reveal"
import { t } from "@/lib/i18n"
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
  stageRef?: RefObject<HTMLDivElement | null>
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

  // Mobile: vertical thumb flick on the empty input stage rolls predictions like an iOS picker drum
  // without opening the keyboard, while normal taps pass straight through to focus the editor.
  const cycleRef = useRef(cycle)
  cycleRef.current = cycle
  useEffect(() => {
    const el = opts.stageRef?.current
    if (!isTouch || !visible || total <= 1 || !el) return
    let startX = 0
    let startY = 0
    let triggered = false
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      startX = e.touches[0].clientX
      startY = e.touches[0].clientY
      triggered = false
    }
    const onMove = (e: TouchEvent) => {
      if (triggered || e.touches.length !== 1) return
      const dx = e.touches[0].clientX - startX
      const dy = e.touches[0].clientY - startY
      if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx) * 1.3) {
        triggered = true
        e.preventDefault()
        cycleRef.current(dy < 0 ? 1 : -1)
      }
    }
    el.addEventListener("touchstart", onStart, { passive: true })
    el.addEventListener("touchmove", onMove, { passive: false })
    return () => {
      el.removeEventListener("touchstart", onStart)
      el.removeEventListener("touchmove", onMove)
    }
  }, [visible, total, opts.stageRef])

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
        {isTouch ? (
          <>
            {total > 1 && (
              <button
                type="button"
                tabIndex={-1}
                className="composer-cue-touch-cycle pointer-events-auto"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  cycle(1)
                }}
              >
                <span>{index + 1}/{total}</span>
                <ChevronsUpDownIcon className="size-3 opacity-70" />
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              className="composer-cue-touch-fill pointer-events-auto"
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                accept()
              }}
            >
              {t("composer.fillCue")}
            </button>
          </>
        ) : (
          <>
            {total > 1 && <span className="composer-cue-count">↑↓ {index + 1}/{total}</span>}
            <kbd className="composer-cue-kbd">Tab</kbd>
          </>
        )}
      </div>
    </div>
  )
}

export function SuggestionCue({ state }: { state: SuggestionCueState }) {
  if (!state.visible) return null
  return <CueStage state={state} />
}
