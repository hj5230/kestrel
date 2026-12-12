// Compact "Sources" bar under replies that used web search/fetch, opening a list of sources and images.
import { useState } from "preact/hooks"
import { ArrowUpRightIcon, ExternalLinkIcon, GlobeIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Panel } from "./pickers"
import { stepRow } from "./step-row"
import type { WebImage, WebSource } from "./web-media"
import { openLink } from "@/lib/links"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { toast } from "sonner"

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

export function ReplySources({ sources, images }: { sources: WebSource[]; images: WebImage[] }) {
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<WebImage | null>(null)
  const [broken, setBroken] = useState<Record<string, boolean>>({})
  if (!sources.length && !images.length) return null
  const domains = [...new Set(sources.map((s) => hostOf(s.url)))].slice(0, 3)
  const visibleImages = images.filter((img) => !broken[img.url])

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      <Panel
        open={open}
        onOpenChange={setOpen}
        popoverClassName="w-96 max-w-[calc(100vw-2rem)] p-0"
        sheetClassName="p-0 pb-[max(0.75rem,var(--inset-bottom))]"
        trigger={
          <button
            type="button"
            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground pointer-coarse:min-h-8"
          >
            <GlobeIcon className="size-3 shrink-0" />
            <span className="shrink-0 font-medium text-foreground/90">
              {sources.length ? t("sources.count", { n: sources.length }) : t("sources.images")}
            </span>
            {domains.length > 0 && (
              <span className="min-w-0 truncate opacity-75">
                · {domains.join(", ")}
              </span>
            )}
          </button>
        }
      >
        <div className="grid max-h-[65vh] gap-2 overflow-y-auto p-3">
          {visibleImages.length > 0 && (
            <div className="grid gap-1.5">
              <div className="text-xs font-medium text-muted-foreground">{t("sources.images")}</div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {visibleImages.map((img) => (
                  <button
                    key={img.url}
                    type="button"
                    onClick={() => { setOpen(false); setPreview(img) }}
                    className="h-20 w-28 shrink-0 overflow-hidden rounded-lg border bg-muted/40 transition-opacity hover:opacity-90"
                  >
                    <img
                      src={img.url}
                      alt={img.description ?? ""}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => setBroken((prev) => ({ ...prev, [img.url]: true }))}
                      className="size-full object-cover"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}
          {sources.length > 0 && (
            <div className="grid gap-1">
              <div className="text-xs font-medium text-muted-foreground">{t("sources.label")}</div>
              <ul className="grid gap-0.5">
                {sources.map((s) => (
                  <li key={s.url}>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className={cn(stepRow, "mx-0 w-full text-foreground/90 hover:bg-muted")}
                    >
                      <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px]">{s.title || hostOf(s.url)}</div>
                        <div className="truncate text-[11px] text-muted-foreground">{hostOf(s.url)}</div>
                      </div>
                      <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground opacity-70" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Panel>
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">{preview?.description || t("common.image")}</DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="grid gap-3">
              <img src={preview.url} alt={preview.description ?? ""} referrerPolicy="no-referrer" className="max-h-[72vh] w-full rounded-lg object-contain" />
              <div className="flex justify-end">
                <Button variant="outline" size="sm" onClick={() => openLink(preview.url).catch(() => toast.error(t("link.openFailed")))}>
                  <ExternalLinkIcon />
                  {t("sources.openOriginal")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
