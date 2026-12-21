// Fade in newly streamed text so the last stretch of a reply reads as a soft gradient: each piece starts faint and
// comes up to full over FADE_MS, and pieces within one step start a little apart, left to right.
//
// No CSS animations: Markdown is rendered with innerHTML, so every repaint replaced the animated spans and WebKit
// had to start a hundred animations again, about 30 times a second. Instead each piece gets a plain inline opacity
// worked out from its age, at most every FRAME_MS, and only for text still fading. Ages are kept per reply block
// outside the component (the row is re-created when the streamed message is stored). Opacity never rises along
// the text, so Markdown that changes shape mid-stream ("**" becoming bold shifts the offsets) cannot leave older
// text fainter than newer.
import type { RefObject } from "preact"
import { useLayoutEffect, useRef } from "preact/hooks"

const FADE_MS = 900
/** Opacity of a piece that has just appeared. */
const FLOOR = 0.1
/** Spread of start times across one step, per character and at most. */
const STAGGER_MS = 14
const STAGGER_MAX_MS = 360
/** Past this many faded pieces, neighbouring characters share one. */
const MAX_PIECES = 120
const FRAME_MS = 32

interface Step { from: number; to: number; at: number }
interface Reveal { length: number; steps: Step[] }

const reveals = new Map<string, Reveal>()

/** Clears stale fade-in steps for messages that completed while disconnected. */
export function clearRevealsForStored(timestamps: Set<number>) {
  for (const id of reveals.keys()) {
    const ts = Number(id.split(":")[0])
    if (timestamps.has(ts)) reveals.delete(id)
  }
}

/** When the character at `offset` starts to fade in. */
function birth(step: Step, offset: number): number {
  const span = Math.max(1, step.to - step.from)
  return step.at + (Math.min(STAGGER_MAX_MS, span * STAGGER_MS) * (offset - step.from)) / span
}

function level(step: Step | undefined, offset: number, now: number): number {
  if (!step) return 1
  const x = Math.min(1, Math.max(0, (now - birth(step, offset)) / FADE_MS))
  return FLOOR + (1 - FLOOR) * (1 - (1 - x) ** 3)
}

function unwrap(root: HTMLElement) {
  const spans = root.querySelectorAll(".reveal-tail")
  if (!spans.length) return
  const parents = new Set<Node>()
  spans.forEach((span) => {
    if (span.parentNode) parents.add(span.parentNode)
    span.replaceWith(...span.childNodes)
  })
  parents.forEach((p) => p.normalize())
}

/** Sets the opacity of everything still fading; false once nothing is. */
function paint(root: HTMLElement, state: Reveal, now: number): boolean {
  unwrap(root)
  state.steps = state.steps.filter((s) => now - birth(s, s.to) < FADE_MS)
  if (!state.steps.length) return false
  const first = state.steps[0]!.from
  const group = Math.max(1, Math.ceil((state.length - first) / MAX_PIECES))
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)
  let offset = 0
  let step = 0
  let ceiling = 1
  for (const node of nodes) {
    const start = offset
    offset += node.length
    if (offset <= first || node.parentElement?.closest("pre, code, button")) continue
    const from = Math.max(0, first - start)
    const tail = from ? node.splitText(from) : node
    const data = tail.data
    const fragment = document.createDocumentFragment()
    for (let i = 0; i < data.length; ) {
      let end = Math.min(data.length, i + group)
      const c = data.charCodeAt(end - 1)
      if (end < data.length && c >= 0xd800 && c <= 0xdbff) end++
      const at = start + from + i
      while (step < state.steps.length - 1 && at >= state.steps[step]!.to) step++
      const s = state.steps[step]!
      ceiling = Math.min(ceiling, level(at >= s.from && at < s.to ? s : undefined, at, now))
      const piece = data.slice(i, end)
      i = end
      if (ceiling > 0.995 || /^\s+$/.test(piece)) { fragment.appendChild(document.createTextNode(piece)); continue }
      const span = document.createElement("span")
      span.className = "reveal-tail"
      span.style.opacity = ceiling.toFixed(3)
      span.textContent = piece
      fragment.appendChild(span)
    }
    tail.replaceWith(fragment)
  }
  return true
}

export function useTextReveal(active: boolean, id?: string, externalRef?: RefObject<HTMLDivElement | null>) {
  const ownRef = useRef<HTMLDivElement>(null)
  const ref = externalRef ?? ownRef
  const own = useRef<Reveal>({ length: 0, steps: [] })
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const state = (id && reveals.get(id)) || own.current
    if (id) reveals.set(id, state)
    unwrap(root)
    const length = (root.textContent ?? "").length
    const now = performance.now()
    if (length < state.length) state.steps = state.steps.filter((s) => s.from < length).map((s) => ({ ...s, to: Math.min(s.to, length) }))
    if (active && length > state.length) state.steps.push({ from: state.length, to: length, at: now })
    state.length = length
    const finish = () => { if (!active && id) reveals.delete(id) }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      state.steps = []
      return finish()
    }
    if (!paint(root, state, now)) return finish()
    // Keep fading between repaints: the pace holds text back to whole clauses, and nothing repaints after the end.
    let raf = 0
    let last = now
    const frame = (t: number) => {
      if (t - last >= FRAME_MS) {
        last = t
        if (!paint(root, state, t)) return finish()
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  })
  return ref
}
