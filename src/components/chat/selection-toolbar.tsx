// Text selection actions for assistant replies and user messages.
// Desktop renders a floating Quote / Copy pill; touch devices rely on iOS's native edit menu
// customized via Aviary's `aviary_edit_menu` bridge (Quote + Copy first, no duplicate HTML pill).
import { useEffect, useRef, useState } from "preact/hooks"
import type { RefObject } from "preact"
import { CopyIcon, QuoteIcon } from "lucide-react"
import { toast } from "sonner"
import { isMobileApp, isTouch } from "@/lib/platform"
import { lang, t } from "@/lib/i18n"
import { registerNativeQuoteHandler, setNativeQuoteMenu } from "@/lib/native-menu"

interface SelectionPopup {
  text: string
  x: number
  y: number
  above: boolean
}

const PILL_HALF_W = 62

function nodeElement(node: Node | null): Element | null {
  return node instanceof Element ? node : node?.parentElement ?? null
}

function readQuotableSelection(container: HTMLElement): { sel: Selection; text: string } | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const text = sel.toString().trim()
  if (!text) return null
  const anchorEl = nodeElement(sel.anchorNode)
  const focusEl = nodeElement(sel.focusNode)
  if (!anchorEl || !focusEl || !container.contains(anchorEl) || !container.contains(focusEl)) return null
  if (!anchorEl.closest("[data-quotable]") && !focusEl.closest("[data-quotable]")) return null
  return { sel, text }
}

function readDesktopPopup(container: HTMLElement): SelectionPopup | null {
  const hit = readQuotableSelection(container)
  if (!hit) return null
  const range = hit.sel.getRangeAt(0)
  let rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    const first = range.getClientRects()[0]
    if (!first) return null
    rect = first
  }
  const box = container.getBoundingClientRect()
  if (rect.bottom < box.top || rect.top > box.bottom) return null

  const minX = Math.max(12 + PILL_HALF_W, box.left + PILL_HALF_W)
  const maxX = Math.min(window.innerWidth - 12 - PILL_HALF_W, box.right - PILL_HALF_W)
  const rawX = (rect.left + rect.right) / 2
  const x = minX <= maxX ? Math.min(Math.max(rawX, minX), maxX) : window.innerWidth / 2
  const above = rect.top - box.top > 52
  const y = above ? rect.top - 10 : rect.bottom + 10
  return { text: hit.text, x, y, above }
}

const BTN =
  "flex items-center justify-center gap-1 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground active:bg-foreground/12"

function useNativeSelectionMenu(containerRef: RefObject<HTMLElement | null>, onQuote: (text: string) => void) {
  const quoteTitle = t("msg.quote")
  const onQuoteRef = useRef(onQuote)
  onQuoteRef.current = onQuote

  useEffect(() => {
    if (!isMobileApp) return
    let lastText = ""
    let clearLastTimer: ReturnType<typeof setTimeout> | null = null

    const sync = () => {
      const container = containerRef.current
      const hit = container ? readQuotableSelection(container) : null
      if (hit) {
        if (clearLastTimer !== null) {
          clearTimeout(clearLastTimer)
          clearLastTimer = null
        }
        lastText = hit.text
        setNativeQuoteMenu(true, quoteTitle)
      } else {
        setNativeQuoteMenu(false, quoteTitle)
        if (clearLastTimer === null && lastText) {
          clearLastTimer = setTimeout(() => {
            clearLastTimer = null
            lastText = ""
          }, 250)
        }
      }
    }

    sync()
    document.addEventListener("selectionchange", sync)
    const unregister = registerNativeQuoteHandler(() => {
      const container = containerRef.current
      const text = (container ? readQuotableSelection(container)?.text : undefined) || lastText
      if (!text) return
      lastText = ""
      window.getSelection()?.removeAllRanges()
      setNativeQuoteMenu(false, quoteTitle)
      onQuoteRef.current(text)
    })

    return () => {
      if (clearLastTimer !== null) clearTimeout(clearLastTimer)
      document.removeEventListener("selectionchange", sync)
      unregister()
      setNativeQuoteMenu(false)
    }
  }, [containerRef, quoteTitle, lang.value])
}

export function SelectionToolbar({
  containerRef,
  onQuote,
}: {
  containerRef: RefObject<HTMLElement | null>
  onQuote: (text: string) => void
}) {
  useNativeSelectionMenu(containerRef, onQuote)

  const [popup, setPopup] = useState<SelectionPopup | null>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    if (isTouch) return
    const clearTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
    const updateNow = () => {
      const container = containerRef.current
      setPopup(container ? readDesktopPopup(container) : null)
    }
    const onSelectionChange = () => {
      clearTimer()
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) {
        setPopup(null)
        return
      }
      timerRef.current = setTimeout(updateNow, 60)
    }
    const onPointerEnd = (e: Event) => {
      if (toolbarRef.current?.contains(e.target as Node)) return
      clearTimer()
      requestAnimationFrame(updateNow)
    }
    const onScrollOrResize = () => {
      if (rafRef.current !== null) return
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        updateNow()
      })
    }

    const container = containerRef.current
    document.addEventListener("selectionchange", onSelectionChange)
    document.addEventListener("mouseup", onPointerEnd)
    document.addEventListener("keyup", onPointerEnd)
    container?.addEventListener("scroll", onScrollOrResize, { passive: true })
    window.addEventListener("resize", onScrollOrResize, { passive: true })
    return () => {
      clearTimer()
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      document.removeEventListener("selectionchange", onSelectionChange)
      document.removeEventListener("mouseup", onPointerEnd)
      document.removeEventListener("keyup", onPointerEnd)
      container?.removeEventListener("scroll", onScrollOrResize)
      window.removeEventListener("resize", onScrollOrResize)
    }
  }, [containerRef])

  if (isTouch || !popup) return null

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges()
    setPopup(null)
  }

  const quote = () => {
    const text = popup.text
    clearSelection()
    onQuote(text)
  }

  const copy = () => {
    const text = popup.text
    void navigator.clipboard.writeText(text).then(() => toast(t("common.copied"))).catch(() => {})
    clearSelection()
  }

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      data-slot="selection-toolbar"
      style={{
        left: `${popup.x}px`,
        top: `${popup.y}px`,
        transform: `translate(-50%, ${popup.above ? "-100%" : "0%"})`,
      }}
      onMouseDown={(e) => e.preventDefault()}
      className="fixed z-40 inline-flex items-center overflow-hidden rounded-full bg-[oklch(0.92_0_0/0.58)] text-muted-foreground shadow-[0_4px_16px_rgb(0_0_0/0.12)] backdrop-blur-xl backdrop-saturate-150 animate-in fade-in-0 zoom-in-95 duration-120 dark:bg-[oklch(0.32_0_0/0.48)] dark:shadow-[0_6px_20px_rgb(0_0_0/0.4)]"
    >
      <button type="button" onClick={quote} className={`${BTN} pr-2 pl-2.5`}>
        <QuoteIcon className="size-3.5 shrink-0" />
        <span>{t("msg.quote")}</span>
      </button>
      <span aria-hidden="true" className="h-3.5 w-px bg-foreground/10" />
      <button type="button" onClick={copy} className={`${BTN} pr-2.5 pl-2`}>
        <CopyIcon className="size-3.5 shrink-0" />
        <span>{t("common.copy")}</span>
      </button>
    </div>
  )
}
