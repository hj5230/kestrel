// Follow new output until the user scrolls away from the bottom.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks"

const BOTTOM_SLACK = 8

export function useStickToBottom(deps: unknown[]) {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const stick = useRef(true)
  const expectedTop = useRef<number | null>(null)
  const [detached, setDetached] = useState(false)

  const setStick = (v: boolean) => {
    stick.current = v
    setDetached(!v)
  }

  const scrollToEnd = (el: HTMLDivElement | null) => {
    if (!el) return
    el.scrollTop = el.scrollHeight
    expectedTop.current = el.scrollTop
  }

  useEffect(() => {
    const el = node
    if (!el) return
    const onScroll = () => {
      const top = el.scrollTop
      if (expectedTop.current !== null && Math.abs(top - expectedTop.current) < 2) return
      expectedTop.current = null
      const distance = el.scrollHeight - top - el.clientHeight
      if (distance <= BOTTOM_SLACK) {
        if (!stick.current) setStick(true)
      } else if (stick.current) {
        setStick(false)
      }
    }
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && el.scrollTop > 0 && stick.current) setStick(false)
    }
    el.addEventListener("scroll", onScroll, { passive: true })
    el.addEventListener("wheel", onWheel, { passive: true })
    return () => {
      el.removeEventListener("scroll", onScroll)
      el.removeEventListener("wheel", onWheel)
    }
  }, [node])

  // Returning to follow mode must scroll even if no new message arrived.
  useLayoutEffect(() => {
    if (stick.current) scrollToEnd(node)
  }, [node, detached, ...deps])

  const jump = useCallback(() => setStick(true), [])

  const follow = useCallback(() => {
    setStick(true)
    requestAnimationFrame(() => scrollToEnd(node))
  }, [node])

  return { ref: setNode, detached, jump, follow }
}
