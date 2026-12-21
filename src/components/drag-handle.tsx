// Smooth 1:1 touch drag-to-dismiss for mobile bottom sheets and sheet-shaped menus.
// Supports dragging from the top grabber OR pulling down anywhere on the sheet when its scroll container is at
// the top; coalesces updates into requestAnimationFrame on GPU translate3d + backdrop opacity while stopping
// touchmove propagation so Radix RemoveScroll never runs getComputedStyle walks mid-gesture.
import { useEffect, useRef } from "preact/hooks"
import { t } from "@/lib/i18n"

const SETTLE_EASE = "200ms cubic-bezier(0.22, 1, 0.36, 1)"

function findVerticalScroller(start: HTMLElement | null, boundary: HTMLElement): HTMLElement | null {
  let el = start
  while (el && el !== boundary.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1) {
      const oy = getComputedStyle(el).overflowY
      if (oy === "auto" || oy === "scroll") return el
    }
    el = el.parentElement
  }
  return null
}

export function DragHandle() {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const handle = ref.current
    const panel = handle?.parentElement
    if (!handle || !panel) return

    type Drag = {
      startX: number; startY: number; anchorY: number; lastY: number; at: number
      velocity: number; distance: number; locked: boolean; fromGrabber: boolean
      scroller: HTMLElement | null; height: number; overlay: HTMLElement | null; popperWrapper: HTMLElement | null
    }
    let drag: Drag | null = null, frame = 0, suppressClick = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const getOverlay = () => panel.parentElement?.querySelector<HTMLElement>(':scope > [data-slot="sheet-overlay"]') ?? null
    const getPopperWrapper = () => (panel.parentElement?.hasAttribute("data-radix-popper-content-wrapper") ? panel.parentElement : null)

    const clickCapture = (e: MouseEvent) => {
      if (!suppressClick) return
      e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false
    }

    const reset = () => {
      cancelAnimationFrame(frame); frame = 0
      panel.style.removeProperty("transform"); panel.style.removeProperty("transition"); panel.style.removeProperty("will-change")
      delete panel.dataset.dragging
      const ov = getOverlay()
      if (ov) { ov.style.removeProperty("opacity"); ov.style.removeProperty("transition"); ov.style.removeProperty("will-change") }
      const pw = getPopperWrapper()
      if (pw) { pw.style.removeProperty("--sheet-scrim-opacity"); delete pw.dataset.scrimDragging }
    }

    const settle = () => {
      panel.dataset.gestureSettled = ""
      const ov = getOverlay()
      if (ov) ov.dataset.gestureSettled = ""
      reset()
    }

    const flush = () => {
      frame = 0
      if (!drag?.locked) return
      const y = drag.distance
      const opacity = String(Math.max(0, Math.min(1, 1 - y / drag.height)))
      panel.style.transform = `translate3d(0, ${y}px, 0)`
      if (drag.overlay) drag.overlay.style.opacity = opacity
      else if (drag.popperWrapper) drag.popperWrapper.style.setProperty("--sheet-scrim-opacity", opacity)
    }

    const isSheetActive = () => handle.offsetParent !== null || getComputedStyle(handle).display !== "none"

    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !isSheetActive()) return
      const target = e.target as HTMLElement | null
      if (!target) return
      const fromGrabber = handle.contains(target)
      if (!fromGrabber && target.closest('input, textarea, select, [contenteditable], [role="slider"], [data-no-sheet-drag]')) return
      const scroller = fromGrabber ? null : findVerticalScroller(target, panel)
      if (scroller && scroller.scrollTop > 1) return
      if (timer) { clearTimeout(timer); timer = undefined }
      const p = e.touches[0]
      drag = {
        startX: p.clientX,
        startY: p.clientY,
        anchorY: p.clientY,
        lastY: p.clientY,
        at: e.timeStamp,
        velocity: 0,
        distance: 0,
        locked: false,
        fromGrabber,
        scroller,
        height: panel.offsetHeight || 320,
        overlay: getOverlay(),
        popperWrapper: getPopperWrapper(),
      }
    }

    const move = (e: TouchEvent) => {
      if (!drag) return
      if (e.touches.length !== 1) return end(true)
      const p = e.touches[0]
      if (!drag.locked) {
        if (drag.scroller && drag.scroller.scrollTop > 1) { drag = null; return }
        const rawDy = p.clientY - drag.startY
        const rawDx = Math.abs(p.clientX - drag.startX)
        if (!drag.fromGrabber) {
          if (rawDy < -6 || (rawDx > 6 && rawDx >= Math.abs(rawDy))) { drag = null; return }
          if (rawDy < 6 || rawDy <= rawDx * 1.15) return
        } else if (Math.abs(rawDy) < 3 && rawDx < 3) {
          return
        }
        drag.locked = true
        drag.anchorY = p.clientY
        drag.lastY = p.clientY
        drag.at = e.timeStamp
        drag.height = panel.offsetHeight || 320
        panel.dataset.dragging = "true"
        panel.style.transition = "none"
        panel.style.willChange = "transform"
        if (drag.overlay) {
          drag.overlay.style.transition = "none"
          drag.overlay.style.willChange = "opacity"
        } else if (drag.popperWrapper) {
          drag.popperWrapper.dataset.scrimDragging = ""
        }
      }

      const dt = e.timeStamp - drag.at
      if (dt > 0) {
        const inst = (p.clientY - drag.lastY) / dt
        drag.velocity = drag.velocity === 0 ? inst : drag.velocity * 0.55 + inst * 0.45
        drag.lastY = p.clientY
        drag.at = e.timeStamp
      }
      drag.distance = Math.max(0, p.clientY - drag.anchorY)
      e.preventDefault()
      e.stopPropagation()
      if (!frame) frame = requestAnimationFrame(flush)
    }

    const end = (cancelled: boolean) => {
      if (!drag) return
      const d = drag
      drag = null
      cancelAnimationFrame(frame)
      frame = 0
      if (!d.locked) return
      suppressClick = true
      setTimeout(() => { suppressClick = false }, 80)

      const close = !cancelled && (d.distance > d.height * 0.28 || (d.distance > 16 && d.velocity > 0.42))
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      const ms = reduced ? 0 : 200
      panel.style.transition = reduced ? "none" : `transform ${SETTLE_EASE}`
      panel.style.transform = close ? `translate3d(0, ${d.height + 40}px, 0)` : "translate3d(0, 0, 0)"
      if (d.overlay) {
        d.overlay.style.transition = reduced ? "none" : `opacity ${SETTLE_EASE}`
        d.overlay.style.opacity = close ? "0" : "1"
      } else if (d.popperWrapper) {
        delete d.popperWrapper.dataset.scrimDragging
        d.popperWrapper.style.setProperty("--sheet-scrim-opacity", close ? "0" : "1")
      }
      timer = setTimeout(() => {
        if (close) {
          panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
          timer = setTimeout(settle, 350)
        } else settle()
      }, ms)
    }

    const onEnd = () => end(false)
    const onCancel = () => end(true)
    panel.addEventListener("click", clickCapture, true)
    panel.addEventListener("touchstart", start, { capture: true, passive: true })
    panel.addEventListener("touchmove", move, { capture: true, passive: false })
    panel.addEventListener("touchend", onEnd, true)
    panel.addEventListener("touchcancel", onCancel, true)
    return () => {
      if (timer) clearTimeout(timer)
      panel.removeEventListener("click", clickCapture, true)
      panel.removeEventListener("touchstart", start, true)
      panel.removeEventListener("touchmove", move, true)
      panel.removeEventListener("touchend", onEnd, true)
      panel.removeEventListener("touchcancel", onCancel, true)
      reset()
    }
  }, [])
  return (
    <button
      ref={ref}
      type="button"
      data-sheet-grabber
      aria-label={t("common.close")}
      onClick={(e) => e.currentTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))}
    >
      <span />
    </button>
  )
}
