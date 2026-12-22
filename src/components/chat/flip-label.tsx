// Interruptible vertical roll-up + horizontal width glide for single-line status labels.
// `.text-shimmer` stays on an inner span so transform animations never override or freeze background-position shimmer.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks"
import { cn } from "@/lib/utils"

const FLIP_IN_MS = 440
const FLIP_OUT_MS = 360
const EASE_IN = "cubic-bezier(0.16, 1, 0.3, 1)"
const EASE_OUT = "cubic-bezier(0.32, 0, 0.2, 1)"

interface Snap {
  fromWidth: number
  fromTransform: string
  fromOpacity: number
}

interface FlipState {
  curr: string
  prev: string | null
  rev: number
  snap: Snap | null
}

export function FlipLabel({ text, className }: { text: string; className?: string }) {
  const outerRef = useRef<HTMLSpanElement>(null)
  const outRef = useRef<HTMLSpanElement>(null)
  const inRef = useRef<HTMLSpanElement>(null)
  const inTextRef = useRef<HTMLSpanElement>(null)
  const animsRef = useRef<Animation[]>([])
  const [state, setState] = useState<FlipState>({ curr: text, prev: null, rev: 0, snap: null })

  const cancelAnims = () => {
    for (const a of animsRef.current) a.cancel()
    animsRef.current = []
  }

  useEffect(() => cancelAnims, [])

  // Capture live mid-flight geometry before committing the new text so rapid updates interrupt seamlessly.
  useLayoutEffect(() => {
    if (text === state.curr) return
    const outerEl = outerRef.current
    const inEl = inRef.current
    const fromWidth = outerEl ? outerEl.getBoundingClientRect().width : 0
    let fromTransform = "translate3d(0, 0, 0)"
    let fromOpacity = 1
    if (inEl && typeof getComputedStyle === "function") {
      const cs = getComputedStyle(inEl)
      if (cs.transform && cs.transform !== "none") fromTransform = cs.transform
      const op = Number(cs.opacity)
      if (Number.isFinite(op)) fromOpacity = op
    }
    cancelAnims()
    setState((s) => ({
      curr: text,
      prev: s.curr,
      rev: s.rev + 1,
      snap: { fromWidth, fromTransform, fromOpacity },
    }))
  }, [text, state.curr])

  useLayoutEffect(() => {
    if (state.rev === 0 || !state.snap) return
    const outerEl = outerRef.current
    const inEl = inRef.current
    const inTextEl = inTextRef.current
    const outEl = outRef.current
    const reduced =
      !outerEl ||
      !inEl ||
      typeof inEl.animate !== "function" ||
      (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)

    if (reduced) {
      setState((s) => (s.prev !== null ? { ...s, prev: null, snap: null } : s))
      return
    }

    // Measure outerEl's exact post-flex target width while inTextEl is whitespace-nowrap (no mid-flight
    // text-overflow: ellipsis eating the trailing glyph and popping open when width finishes).
    const { fromWidth, fromTransform, fromOpacity } = state.snap
    const toWidth = outerEl.getBoundingClientRect().width
    if (inTextEl && inTextEl.scrollWidth > Math.ceil(toWidth) + 1) {
      inTextEl.style.width = `${toWidth}px`
      inTextEl.style.overflow = "hidden"
      inTextEl.style.textOverflow = "ellipsis"
    }
    const active: Animation[] = []

    if (fromWidth > 0 && toWidth > 0 && Math.abs(fromWidth - toWidth) > 0.5) {
      active.push(
        outerEl.animate([{ width: `${fromWidth}px` }, { width: `${toWidth}px` }], {
          duration: FLIP_IN_MS,
          easing: EASE_IN,
        }),
      )
    }

    if (outEl) {
      active.push(
        outEl.animate(
          [
            { opacity: fromOpacity, transform: fromTransform },
            { opacity: 0, transform: "translate3d(0, -100%, 0)" },
          ],
          { duration: FLIP_OUT_MS, easing: EASE_OUT, fill: "forwards" },
        ),
      )
    }

    const rev = state.rev
    const inAnim = inEl.animate(
      [
        { opacity: 0, transform: "translate3d(0, 100%, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      { duration: FLIP_IN_MS, easing: EASE_IN },
    )
    inAnim.onfinish = () => {
      if (inTextEl) {
        inTextEl.style.width = ""
        inTextEl.style.overflow = ""
        inTextEl.style.textOverflow = ""
      }
      setState((s) => (s.rev === rev && s.prev !== null ? { ...s, prev: null, snap: null } : s))
    }
    active.push(inAnim)
    animsRef.current = active
  }, [state.rev])

  const transitioning = state.prev !== null
  return (
    <span ref={outerRef} className="relative block min-w-0 overflow-hidden">
      {transitioning && (
        <span
          ref={outRef}
          key={`out-${state.rev}`}
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 block whitespace-nowrap"
        >
          <span className={cn("block", className)}>{state.prev}</span>
        </span>
      )}
      <span ref={inRef} key={`in-${state.rev}`} className="block min-w-0">
        <span ref={inTextRef} className={cn("block", transitioning ? "whitespace-nowrap" : "truncate", className)}>
          {state.curr}
        </span>
      </span>
    </span>
  )
}
