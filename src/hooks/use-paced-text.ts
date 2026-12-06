// Show a streamed block at the pace in lib/pacing.ts rather than as fast as chunks arrive. `id` names the block
// across the switch from streamed to stored (the row is re-created then), so a reply that is still being revealed
// when the model finishes carries on smoothly instead of jumping to its end. Text loaded from history has no pace
// and shows at once.
import { useEffect, useRef, useState } from "preact/hooks"
import { cut, endPace, paceOf, revealEnd, setPace, startPace, stepPace } from "@/lib/pacing"

/** Repaint at most this often: Markdown is parsed again on every repaint. */
const FRAME_MS = 33

export function usePacedText(id: string | undefined, text: string, streaming: boolean): { text: string; active: boolean } {
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  const live = !!id && !reduced && (streaming || !!paceOf(id))
  const [, repaint] = useState(0)
  const latest = useRef({ text, streaming })
  latest.current = { text, streaming }

  useEffect(() => {
    if (!id || !live) return
    if (!paceOf(id)) setPace(id, startPace())
    let raf = 0
    let last = performance.now()
    let painted = -1
    let paintedAt = 0
    const tick = (now: number) => {
      // A background tab gets no frames; don't let the gap count as one huge step.
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const { text: full, streaming: open } = latest.current
      const pace = stepPace(paceOf(id) ?? startPace(), full.length, dt)
      setPace(id, pace)
      const n = revealEnd(full, pace.shown, pace.rate)
      const done = Math.floor(pace.shown) >= full.length
      if (n !== painted && (done || now - paintedAt >= FRAME_MS)) {
        painted = n
        paintedAt = now
        repaint((x) => x + 1)
      }
      if (done && !open) {
        endPace(id)
        repaint((x) => x + 1)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      // Left for good (not re-created as the stored row): drop the progress.
      if (!latest.current.streaming && (paceOf(id)?.shown ?? 0) >= latest.current.text.length) endPace(id)
    }
  }, [id, live])

  const pace = id ? paceOf(id) : undefined
  if (!live || !pace) return { text, active: streaming }
  return { text: cut(text, revealEnd(text, pace.shown, pace.rate)), active: true }
}
