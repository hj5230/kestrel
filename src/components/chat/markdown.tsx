// Sanitized Markdown with a lightweight reveal on newly streamed text only.
import { memo } from "preact/compat"
import { useEffect, useState } from "preact/hooks"
import { ExternalLinkIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useTextReveal } from "@/hooks/use-text-reveal"
import { usePacedText } from "@/hooks/use-paced-text"
import { openLink } from "@/lib/links"
import { renderMarkdown } from "@/lib/markdown"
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
  const ref = useTextReveal(shown.active, pace)
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)

  // Image error events don't bubble; capture them on the container so broken external images vanish cleanly.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onError = (e: Event) => {
      const target = e.target as HTMLElement | null
      if (target?.tagName !== "IMG") return
      const figure = target.closest(".md-figure") as HTMLElement | null
      if (figure) figure.dataset.broken = "true"
      else target.style.display = "none"
    }
    el.addEventListener("error", onError, true)
    return () => el.removeEventListener("error", onError, true)
  }, [ref])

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
      setPreview({ src: imgBtn.dataset.imgSrc, alt: imgBtn.dataset.imgAlt ?? "" })
    }
  }

  return (
    <>
      <div
        ref={ref}
        className={cn("markdown text-[0.875rem] pointer-coarse:text-base", className)}
        onClick={onClick as any}
        dangerouslySetInnerHTML={{ __html: renderMarkdown(shown.text, { breaks, partial: shown.active, allowedImages }) }}
      />
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">{preview?.alt || t("common.image")}</DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="grid gap-3">
              <img src={preview.src} alt={preview.alt} referrerPolicy="no-referrer" className="max-h-[72vh] w-full rounded-lg object-contain" />
              <div className="flex justify-end">
                <Button variant="outline" size="sm" onClick={() => openLink(preview.src).catch(() => toast.error(t("link.openFailed")))}>
                  <ExternalLinkIcon />
                  {t("sources.openOriginal")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
})
