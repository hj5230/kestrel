// How the transcript scrolls, after chat apps such as Gemini: a prompt you send glides to the top of the view and
// the reply grows into the empty space below it. Streaming text never moves the view; following the bottom turned
// the page a line at a time however it was eased. When the reply runs past the bottom the ↓ button appears.
// A session that is opened lands at the end of what is there.
//
// The room below a held prompt is a spacer at the end of the transcript, sized so the prompt can sit at the top.
// As the reply grows the spacer shrinks by the same amount, so the scroll height and the view stay put.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks"

/** Room above a prompt held at the top. */
const TOP_GAP = 16
/** The end of the content this far below the view counts as "more below". */
const SLACK = 8
/** A newly opened session keeps landing at the end while it renders, until the reader scrolls or this passes. */
const SETTLE_MS = 1200
/** A sent prompt that has not appeared by then (the send failed) is no longer waited for. */
const PIN_MS = 3000

const offsetIn = (el: HTMLElement, child: Element) => child.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop

export function useTurnScroll(sessionId: string, resyncEpoch = 0) {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const spacer = useRef<HTMLDivElement>(null)
  const [below, setBelow] = useState(false)
  /** The last prompt before a send, while waiting for the new one to appear. */
  const pin = useRef<{ before: Element | null; since: number } | null>(null)
  /** The prompt held at the top, whose reply the spacer makes room for. */
  const held = useRef<Element | null>(null)
  const settleUntil = useRef(0)

  const measure = useCallback(() => {
    const el = node
    const gap = spacer.current
    if (!el || !gap) return
    const prompts = el.querySelectorAll("[data-prompt]")
    const last = prompts[prompts.length - 1] ?? null
    let fresh = false
    const p = pin.current
    if (p && last && last !== p.before) {
      pin.current = null
      held.current = last
      fresh = true
    } else if (p && performance.now() - p.since > PIN_MS) pin.current = null
    // The stored prompt replaces the one shown while sending; it is the same turn.
    if (held.current && !held.current.isConnected) held.current = last
    const end = offsetIn(el, gap)
    const after = el.scrollHeight - end - gap.offsetHeight
    const h = held.current
    const height = h ? Math.max(0, el.clientHeight - TOP_GAP - after - (end - offsetIn(el, h))) : 0
    if (Math.abs(gap.offsetHeight - height) > 0.5) gap.style.height = `${height}px`
    if (fresh && h) el.scrollTo({ top: offsetIn(el, h) - TOP_GAP, behavior: "smooth" })
    else if (performance.now() < settleUntil.current) el.scrollTop = el.scrollHeight
    setBelow(end - (el.scrollTop + el.clientHeight) > SLACK)
  }, [node])

  useLayoutEffect(() => {
    pin.current = null
    held.current = null
    settleUntil.current = performance.now() + SETTLE_MS
    if (spacer.current) spacer.current.style.height = "0px"
    measure()
  }, [sessionId, measure])

  useEffect(() => {
    if (!resyncEpoch || !node) return
    const gap = spacer.current
    const end = gap ? offsetIn(node, gap) : node.scrollHeight
    const nearBottom = end - (node.scrollTop + node.clientHeight) <= 48
    if (nearBottom || pin.current) settleUntil.current = performance.now() + 400
    measure()
  }, [resyncEpoch, node, measure])

  useEffect(() => {
    const el = node
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    const stop = () => (settleUntil.current = 0)
    el.addEventListener("scroll", measure, { passive: true })
    el.addEventListener("wheel", stop, { passive: true })
    el.addEventListener("touchstart", stop, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener("scroll", measure)
      el.removeEventListener("wheel", stop)
      el.removeEventListener("touchstart", stop)
    }
  }, [node, measure])

  /** Call before sending: the next prompt to appear is brought to the top. */
  const hold = useCallback(() => {
    const prompts = node?.querySelectorAll("[data-prompt]")
    pin.current = { before: prompts?.[prompts.length - 1] ?? null, since: performance.now() }
    settleUntil.current = 0
  }, [node])

  const jump = useCallback(() => {
    const el = node
    const gap = spacer.current
    if (!el || !gap) return
    settleUntil.current = 0
    el.scrollTo({ top: el.scrollHeight - gap.offsetHeight - el.clientHeight, behavior: "smooth" })
  }, [node])

  return { ref: setNode, spacer, below, hold, jump }
}
