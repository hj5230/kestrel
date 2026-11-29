// Follow new output until the user scrolls away from the bottom; follow again once they scroll back down to it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks"
import { nextStick } from "./stick-rule"

export function useStickToBottom(deps: unknown[]) {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const stick = useRef(true)
  const expectedTop = useRef<number | null>(null)
  const lastTop = useRef(0)
  const [detached, setDetached] = useState(false)

  const setStick = (v: boolean) => {
    if (stick.current === v) return
    stick.current = v
    setDetached(!v)
  }

  const scrollToEnd = (el: HTMLDivElement | null) => {
    if (!el) return
    el.scrollTop = el.scrollHeight
    expectedTop.current = el.scrollTop
    lastTop.current = el.scrollTop
  }

  useEffect(() => {
    const el = node
    if (!el) return
    lastTop.current = el.scrollTop
    const onScroll = () => {
      const top = el.scrollTop
      const moved = top - lastTop.current
      lastTop.current = top
      // Our own scroll to the end, not the user's.
      if (expectedTop.current !== null && Math.abs(top - expectedTop.current) < 2) return
      expectedTop.current = null
      setStick(nextStick(stick.current, moved, el.scrollHeight - top - el.clientHeight))
    }
    // The wheel says "up" before the scroll lands, so a first small step already stops the follow.
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && el.scrollTop > 0) setStick(false)
    }
    el.addEventListener("scroll", onScroll, { passive: true })
    el.addEventListener("wheel", onWheel, { passive: true })
    return () => {
      el.removeEventListener("scroll", onScroll)
      el.removeEventListener("wheel", onWheel)
    }
  }, [node])

  useLayoutEffect(() => {
    if (stick.current) scrollToEnd(node)
  }, [node, ...deps])

  const jump = useCallback(() => {
    setStick(true)
    scrollToEnd(node)
  }, [node])

  const follow = useCallback(() => {
    setStick(true)
    requestAnimationFrame(() => scrollToEnd(node))
  }, [node])

  return { ref: setNode, detached, jump, follow }
}
