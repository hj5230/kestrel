// Sanitized Markdown with a lightweight reveal on newly streamed text and smooth fixed-area image loading.
import { memo } from "preact/compat"
import { useEffect, useLayoutEffect, useRef } from "preact/hooks"
import { useTextReveal } from "@/hooks/use-text-reveal"
import { usePacedText } from "@/hooks/use-paced-text"
import { openImagePreview } from "@/lib/file-preview"
import { renderMarkdown } from "@/lib/markdown"
import { reconcileMarkdownHtml } from "@/lib/markdown-dom"
import { observeMarkdownImages, preloadAllowedImages, syncMarkdownImages } from "@/lib/markdown-image"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

function handleCopy(btn: HTMLElement) {
  const code = btn.closest("pre")?.querySelector("code")?.textContent ?? ""
  navigator.clipboard.writeText(code)
  btn.textContent = t("common.copied")
  setTimeout(() => (btn.textContent = t("common.copy")), 1200)
}

export const Markdown = memo(function Markdown({
  text,
  className,
  streaming,
  breaks,
  pace,
  allowedImages,
}: {
  text: string
  className?: string
  streaming?: boolean
  breaks?: boolean
  pace?: string
  allowedImages?: ReadonlySet<string>
}) {
  // A streamed reply is revealed at a steady pace (lib/pacing.ts); the tail animation softens each step.
  const shown = usePacedText(pace, text, !!streaming)
  const rootRef = useRef<HTMLDivElement>(null)
  const html = renderMarkdown(shown.text, { breaks, partial: shown.active, allowedImages })

  useEffect(() => {
    preloadAllowedImages(allowedImages)
  }, [allowedImages])

  // Reconcile HTML before useTextReveal runs so live .md-figure nodes stay mounted and sized across streaming frames.
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    reconcileMarkdownHtml(el, html)
    syncMarkdownImages(el, shown.active || !!streaming)
  }, [html, shown.active, streaming])

  useTextReveal(shown.active, pace, rootRef)

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    return observeMarkdownImages(el)
  }, [])

  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    const copyBtn = target?.closest("[data-copy]") as HTMLElement | null
    if (copyBtn) {
      handleCopy(copyBtn)
      return
    }
    const imgBtn = target?.closest("[data-img-src]") as HTMLElement | null
    if (imgBtn?.dataset.imgSrc) {
      e.preventDefault()
      openImagePreview(imgBtn.dataset.imgSrc, imgBtn.dataset.imgAlt ?? "", imgBtn)
    }
  }

  return (
    <div
      ref={rootRef}
      className={cn("markdown text-[0.875rem] pointer-coarse:text-base", className)}
      onClick={onClick as any}
    />
  )
})
