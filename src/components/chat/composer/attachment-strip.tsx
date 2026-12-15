// The row of pending pictures and files above the input, all equal-sized square tiles side by side.
import { useState } from "preact/hooks"
import { FileIcon, XIcon } from "lucide-react"
import type { StagedFile } from "@/lib/api"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { t } from "@/lib/i18n"
import type { Attachment } from "./use-attachments"

function fileExt(name: string): string | null {
  const dot = name.lastIndexOf(".")
  if (dot <= 0 || dot === name.length - 1) return null
  const ext = name.slice(dot + 1).toUpperCase()
  return ext.length <= 5 ? ext : null
}

const REMOVE =
  "absolute -top-1.5 -right-1.5 hidden size-5 items-center justify-center rounded-full border bg-background shadow group-hover/tile:flex pointer-coarse:-top-2.5 pointer-coarse:-right-2.5 pointer-coarse:flex pointer-coarse:size-7"

export function AttachmentStrip({
  images,
  files,
  converting,
  onRemoveImage,
  onRemoveFile,
  className,
}: {
  images: Attachment[]
  files: StagedFile[]
  converting: number
  onRemoveImage: (i: number) => void
  onRemoveFile: (i: number) => void
  className?: string
}) {
  const [preview, setPreview] = useState<{ src: string; name?: string } | null>(null)
  if (!images.length && !files.length && !converting) return null
  return (
    <>
      <div className={className ?? "flex flex-wrap gap-2 px-1 pb-2"}>
        {converting > 0 && (
          <div className="flex size-16 shrink-0 items-center justify-center rounded-xl border bg-muted/40 text-muted-foreground" aria-label={t("composer.preparing")}>
            <Spinner />
          </div>
        )}
        {images.map((img, i) => {
          const src = `data:${img.mimeType};base64,${img.data}`
          return (
            <div key={`img-${i}`} className="group/tile relative size-16 shrink-0">
              <button
                type="button"
                aria-label={img.name || t("common.image")}
                onClick={() => setPreview({ src, name: img.name })}
                className="size-full overflow-hidden rounded-xl border bg-muted/40 transition-opacity hover:opacity-90"
              >
                <img src={src} alt={img.name ?? ""} className="size-full object-cover" />
              </button>
              <button type="button" aria-label={t("common.remove")} onClick={() => onRemoveImage(i)} className={REMOVE}>
                <XIcon className="size-3" />
              </button>
            </div>
          )
        })}
        {files.map((file, i) => {
          const ext = fileExt(file.name)
          return (
            <div key={`file-${file.name}-${i}`} title={file.name} className="group/tile relative size-16 shrink-0">
              <div className="flex size-full flex-col justify-between overflow-hidden rounded-xl border bg-muted/40 p-1.5 text-left">
                <div className="flex items-center justify-between gap-1">
                  <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  {ext && <span className="rounded bg-muted px-1 py-0.5 font-mono text-[8px] leading-none font-medium text-muted-foreground">{ext}</span>}
                </div>
                <span className="line-clamp-2 break-all text-[10px] leading-tight text-foreground/90">{file.name}</span>
              </div>
              <button type="button" aria-label={t("common.remove")} onClick={() => onRemoveFile(i)} className={REMOVE}>
                <XIcon className="size-3" />
              </button>
            </div>
          )
        })}
      </div>
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">{preview?.name || t("common.image")}</DialogTitle>
          </DialogHeader>
          {preview && <img src={preview.src} alt={preview.name ?? ""} className="max-h-[75vh] w-full rounded-lg object-contain" />}
        </DialogContent>
      </Dialog>
    </>
  )
}
