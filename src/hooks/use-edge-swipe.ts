// Edge and drawer drags move the actual Radix drawer directly on the GPU compositor (inline translate3d +
// overlay opacity — never inherited :root CSS variables, and stopping touchmove propagation so RemoveScroll
// does not walk getComputedStyle on every touch sample). Handles both the left sidebar and right-side sheets.
import { useEffect, useRef } from "preact/hooks"

const SETTLE_EASE = "200ms cubic-bezier(0.22, 1, 0.36, 1)"

function canScrollHorizontally(start: HTMLElement | null, boundary: HTMLElement, dir: number): boolean {
  let el = start
  while (el && el !== boundary.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX
      if (ox === "auto" || ox === "scroll") {
        if (dir > 0 && el.scrollLeft > 0) return true
        if (dir < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true
      }
    }
    el = el.parentElement
  }
  return false
}

export function useEdgeSwipe(enabled: boolean, open: boolean, setOpen: (open: boolean) => void) {
  const state = useRef({ open, setOpen })
  state.current = { open, setOpen }
  useEffect(() => {
    if (!enabled) return
    const root = document.documentElement
    type Drag = {
      kind: "sidebar" | "right-sheet"
      startX: number
      startY: number
      anchorX: number
      initial: boolean
      locked: boolean
      dx: number
      lastX: number
      at: number
      velocity: number
      panelEl: HTMLElement | null
      overlayEl: HTMLElement | null
      width: number
      target: HTMLElement
    }
    let drag: Drag | null = null
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let suppressClick = false

    const querySidebar = () => document.querySelector<HTMLElement>('[data-sidebar="sidebar"][data-mobile="true"]')
    const findOverlay = (el: HTMLElement | null) =>
      el?.parentElement?.querySelector<HTMLElement>(':scope > [data-slot="sheet-overlay"]') ?? null

    const cleanStyles = (el: HTMLElement | null, ov: HTMLElement | null) => {
      if (el) {
        el.style.removeProperty("transform")
        el.style.removeProperty("transition")
        el.style.removeProperty("will-change")
        delete el.dataset.dragging
      }
      if (ov) {
        ov.style.removeProperty("opacity")
        ov.style.removeProperty("transition")
        ov.style.removeProperty("will-change")
      }
    }

    const clearSidebar = (el?: HTMLElement | null, ov?: HTMLElement | null) => {
      cancelAnimationFrame(frame)
      frame = 0
      cleanStyles(el ?? querySidebar(), ov ?? findOverlay(el ?? querySidebar()))
      root.removeAttribute("data-sidebar-drag")
    }

    const flush = () => {
      frame = 0
      if (!drag?.locked) return
      if (!drag.panelEl) {
        const el = querySidebar()
        if (!el) {
          // Portal is still committing after setOpen(true); retry next frame.
          frame = requestAnimationFrame(flush)
          return
        }
        drag.panelEl = el
        drag.overlayEl = findOverlay(el)
        drag.width = el.offsetWidth || 288
        el.style.transition = "none"
        el.style.willChange = "transform"
        if (drag.overlayEl) {
          drag.overlayEl.style.transition = "none"
          drag.overlayEl.style.willChange = "opacity"
        }
      }
      const { panelEl, overlayEl, width, dx, kind, initial } = drag
      if (kind === "sidebar") {
        const x = Math.min(0, Math.max(-width, (initial ? 0 : -width) + dx))
        panelEl.style.transform = `translate3d(${x}px, 0, 0)`
        if (overlayEl) overlayEl.style.opacity = String(Math.max(0, Math.min(1, 1 + x / width)))
        if (root.dataset.sidebarDrag === "opening") root.dataset.sidebarDrag = "tracking"
      } else {
        const x = Math.max(0, Math.min(width, dx))
        panelEl.style.transform = `translate3d(${x}px, 0, 0)`
        if (overlayEl) overlayEl.style.opacity = String(Math.max(0, Math.min(1, 1 - x / width)))
      }
    }

    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1 || root.hasAttribute("data-sidebar-drag")) return
      const p = e.touches[0]
      const target = e.target as HTMLElement | null
      if (!target || target.closest("input, textarea, select, [contenteditable], [data-no-edge-swipe]")) return

      if (state.current.open) {
        if (!target.closest('[data-sidebar="sidebar"], [data-slot="sheet-overlay"]')) return
        const el = querySidebar()
        drag = {
          kind: "sidebar", startX: p.clientX, startY: p.clientY, anchorX: p.clientX,
          initial: true, locked: false, dx: 0, lastX: p.clientX, at: e.timeStamp, velocity: 0,
          panelEl: el, overlayEl: findOverlay(el), width: el?.offsetWidth || 288, target,
        }
        return
      }

      const rightSheet = document.querySelector<HTMLElement>('[data-slot="sheet-content"][data-side="right"][data-state="open"]')
      if (rightSheet) {
        if (!target.closest('[data-slot="sheet-content"][data-side="right"], [data-slot="sheet-overlay"]')) return
        drag = {
          kind: "right-sheet", startX: p.clientX, startY: p.clientY, anchorX: p.clientX,
          initial: true, locked: false, dx: 0, lastX: p.clientX, at: e.timeStamp, velocity: 0,
          panelEl: rightSheet, overlayEl: findOverlay(rightSheet), width: rightSheet.offsetWidth || 320, target,
        }
        return
      }

      if (p.clientX > 28 || document.querySelector('[role="dialog"][data-state="open"], [role="menu"]')) return
      drag = {
        kind: "sidebar", startX: p.clientX, startY: p.clientY, anchorX: p.clientX,
        initial: false, locked: false, dx: 0, lastX: p.clientX, at: e.timeStamp, velocity: 0,
        panelEl: null, overlayEl: null, width: 288, target,
      }
    }

    const move = (e: TouchEvent) => {
      if (!drag) return
      if (e.touches.length !== 1) return end(true)
      const p = e.touches[0]
      if (!drag.locked) {
        const rawDx = p.clientX - drag.startX
        const rawDy = Math.abs(p.clientY - drag.startY)
        if (rawDy > Math.abs(rawDx) && rawDy > 7) { drag = null; return }
        if (Math.abs(rawDx) < 7) return
        if (drag.kind === "sidebar" && !drag.initial && rawDx < 0) { drag = null; return }
        if (drag.kind === "sidebar" && drag.initial && rawDx > 0) { drag = null; return }
        if (drag.kind === "right-sheet" && rawDx < 0) { drag = null; return }
        if (drag.panelEl && canScrollHorizontally(drag.target, drag.panelEl, rawDx)) { drag = null; return }

        drag.locked = true
        drag.anchorX = p.clientX
        drag.lastX = p.clientX
        drag.at = e.timeStamp
        if (drag.kind === "sidebar") {
          if (drag.panelEl) {
            root.dataset.sidebarDrag = "tracking"
            drag.panelEl.style.transition = "none"
            drag.panelEl.style.willChange = "transform"
            if (drag.overlayEl) {
              drag.overlayEl.style.transition = "none"
              drag.overlayEl.style.willChange = "opacity"
            }
          } else {
            root.dataset.sidebarDrag = "opening"
            state.current.setOpen(true)
          }
        } else if (drag.panelEl) {
          drag.panelEl.dataset.dragging = "true"
          drag.panelEl.style.transition = "none"
          drag.panelEl.style.willChange = "transform"
          if (drag.overlayEl) {
            drag.overlayEl.style.transition = "none"
            drag.overlayEl.style.willChange = "opacity"
          }
        }
      }

      const dt = e.timeStamp - drag.at
      if (dt > 0) {
        const inst = (p.clientX - drag.lastX) / dt
        drag.velocity = drag.velocity === 0 ? inst : drag.velocity * 0.55 + inst * 0.45
        drag.lastX = p.clientX
        drag.at = e.timeStamp
      }
      drag.dx = p.clientX - drag.anchorX
      e.preventDefault()
      // Prevent Radix RemoveScroll from running getComputedStyle walks and timers on every touch sample.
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

      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      const ms = reduced ? 0 : 200
      const el = d.panelEl ?? (d.kind === "sidebar" ? querySidebar() : null)
      const ov = d.overlayEl ?? findOverlay(el)
      const width = el?.offsetWidth || d.width

      if (d.kind === "right-sheet") {
        if (!el) return
        const x = Math.max(0, d.dx)
        const close = !cancelled && (x > width * 0.28 || (x > 20 && d.velocity > 0.42))
        el.style.transition = reduced ? "none" : `transform ${SETTLE_EASE}`
        el.style.transform = close ? `translate3d(${width + 24}px, 0, 0)` : "translate3d(0, 0, 0)"
        if (ov) {
          ov.style.transition = reduced ? "none" : `opacity ${SETTLE_EASE}`
          ov.style.opacity = close ? "0" : "1"
        }
        timer = setTimeout(() => {
          if (close) {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
            timer = setTimeout(() => { el.dataset.gestureSettled = ""; cleanStyles(el, ov) }, 300)
          } else {
            el.dataset.gestureSettled = ""
            if (ov) ov.dataset.gestureSettled = ""
            cleanStyles(el, ov)
          }
        }, ms)
        return
      }

      const progress = Math.max(0, Math.min(1, (d.initial ? 1 : 0) + d.dx / width))
      const next = cancelled ? d.initial : Math.abs(d.velocity) > 0.42 ? d.velocity > 0 : progress > 0.5
      if (!el) {
        if (!next) state.current.setOpen(false)
        clearSidebar()
        return
      }
      root.dataset.sidebarDrag = "settling"
      el.style.transition = reduced ? "none" : `transform ${SETTLE_EASE}`
      el.style.transform = next ? "translate3d(0, 0, 0)" : `translate3d(${-width}px, 0, 0)`
      if (ov) {
        ov.style.transition = reduced ? "none" : `opacity ${SETTLE_EASE}`
        ov.style.opacity = next ? "1" : "0"
      }
      timer = setTimeout(() => {
        if (next) {
          el.dataset.gestureSettled = ""
          if (ov) ov.dataset.gestureSettled = ""
          clearSidebar(el, ov)
          return
        }
        state.current.setOpen(false)
        let frames = 0
        const wait = () => (querySidebar() && ++frames < 30 ? (frame = requestAnimationFrame(wait)) : clearSidebar(el, ov))
        frame = requestAnimationFrame(wait)
      }, ms)
    }

    const finish = () => end(false)
    const cancel = () => end(true)
    const click = (e: MouseEvent) => {
      if (suppressClick || root.hasAttribute("data-sidebar-drag")) {
        e.preventDefault()
        e.stopPropagation()
        suppressClick = false
      }
    }
    window.addEventListener("touchstart", start, { capture: true, passive: true })
    window.addEventListener("touchmove", move, { capture: true, passive: false })
    window.addEventListener("touchend", finish, true)
    window.addEventListener("touchcancel", cancel, true)
    window.addEventListener("resize", cancel)
    window.addEventListener("click", click, true)
    return () => {
      if (timer) clearTimeout(timer)
      clearSidebar()
      window.removeEventListener("touchstart", start, true)
      window.removeEventListener("touchmove", move, true)
      window.removeEventListener("touchend", finish, true)
      window.removeEventListener("touchcancel", cancel, true)
      window.removeEventListener("resize", cancel)
      window.removeEventListener("click", click, true)
    }
  }, [enabled])
}
