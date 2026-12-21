// Unified lightbox preview for images, syntax-highlighted / Markdown text files, and binary file metadata.
import { useEffect, useMemo, useState } from "preact/hooks"
import { Dialog as DialogPrimitive } from "radix-ui"
import { CheckIcon, CodeIcon, CopyIcon, EyeIcon, FileIcon, FileTextIcon, XIcon } from "lucide-react"
import type { FilePreview } from "@shared/protocol"
import { Markdown } from "@/components/chat/markdown"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { appInfo } from "@/lib/application/state"
import {
  activePreview,
  closeMediaPreview,
  formatFileSize,
  formatModifiedTime,
  isMarkdownFile,
  PREVIEW_TEXT_SHOWN_LABEL,
  type ActivePreview,
  type OriginBox,
} from "@/lib/file-preview"
import { shortPath } from "@/lib/format"
import { t } from "@/lib/i18n"
import { highlight, languageFromPath } from "@/lib/markdown"

const CLOSE_MS = 195

function fileBadgeExt(name: string): string | null {
  const dot = name.lastIndexOf(".")
  if (dot <= 0 || dot === name.length - 1) return null
  const ext = name.slice(dot + 1).toUpperCase()
  return ext.length <= 6 ? ext : null
}

function stageVars(origin: OriginBox | null): Record<string, string> | undefined {
  if (!origin || typeof window === "undefined") return undefined
  const vw = window.innerWidth || 1
  const vh = window.innerHeight || 1
  const cx = origin.x + origin.width / 2
  const cy = origin.y + origin.height / 2
  const dx = Math.round(cx - vw / 2)
  const dy = Math.round(cy - vh / 2)
  const est = Math.max(origin.width / Math.min(vw * 0.7, 680), origin.height / Math.min(vh * 0.7, 520))
  const scale = Math.min(0.88, Math.max(0.18, Number.isFinite(est) ? est : 0.5))
  return {
    "--preview-tx": `${dx}px`,
    "--preview-ty": `${dy}px`,
    "--preview-s": scale.toFixed(3),
  }
}

function CloseCircle({ state, onClose }: { state: "open" | "closing"; onClose: () => void }) {
  return (
    <div
      data-preview-state={state}
      className="preview-close-wrap absolute -top-9 -right-9 z-10 max-sm:-top-11 max-sm:right-0"
    >
      <button
        type="button"
        aria-label={t("preview.close")}
        onClick={onClose}
        className="flex size-8 items-center justify-center rounded-full bg-black/55 text-white/90 shadow-lg ring-1 ring-white/20 backdrop-blur-md transition-[transform,background-color,color] duration-150 hover:scale-110 hover:bg-black/80 hover:text-white active:scale-95 pointer-coarse:size-9"
      >
        <XIcon className="size-4" />
      </button>
    </div>
  )
}

function TextPreviewCard({ file }: { file: FilePreview }) {
  const md = isMarkdownFile(file.name, file.mimeType)
  const [rawMode, setRawMode] = useState(false)
  const [copied, setCopied] = useState(false)
  const text = file.text ?? ""
  const lang = languageFromPath(file.name)
  const highlighted = useMemo(() => (md && !rawMode ? "" : highlight(text, lang)), [text, lang, md, rawMode])

  const onCopy = () => {
    void navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className="flex max-h-[min(80dvh,46rem)] w-[min(52rem,calc(100vw-6.5rem))] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-2xl max-sm:w-[calc(100vw-2rem)]">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b bg-muted/35 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-[13px] font-medium">{file.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            · {lang || fileBadgeExt(file.name)?.toLowerCase() || "text"} · {formatFileSize(file.size)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {md && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setRawMode((v) => !v)}
              title={rawMode ? t("preview.rendered") : t("preview.raw")}
            >
              {rawMode ? <EyeIcon className="size-3.5" /> : <CodeIcon className="size-3.5" />}
              {rawMode ? t("preview.rendered") : t("preview.raw")}
            </Button>
          )}
          <Button variant="ghost" size="xs" onClick={onCopy}>
            {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
            {copied ? t("common.copied") : t("common.copy")}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {text.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-muted-foreground">{t("preview.emptyText")}</div>
        ) : md && !rawMode ? (
          <div className="p-5 select-text sm:p-6">
            <Markdown text={text} />
          </div>
        ) : (
          <pre className="m-0 min-h-full overflow-x-auto bg-code p-4 font-mono text-[12.5px] leading-[1.6] select-text">
            <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
          </pre>
        )}
      </div>
      {file.truncated && (
        <div className="shrink-0 border-t bg-muted/30 px-4 py-1.5 text-[11px] text-muted-foreground">
          {t("preview.truncated", { shown: PREVIEW_TEXT_SHOWN_LABEL, total: formatFileSize(file.size) })}
        </div>
      )}
    </div>
  )
}

function BinaryPreviewCard({ file }: { file: FilePreview }) {
  const ext = fileBadgeExt(file.name)
  const home = appInfo.value?.home
  const rows: { label: string; value: string; mono?: boolean }[] = [
    { label: t("preview.meta.type"), value: ext ? `${ext} · ${file.mimeType}` : file.mimeType, mono: true },
    {
      label: t("preview.meta.size"),
      value: file.size >= 1024 ? `${formatFileSize(file.size)} (${file.size.toLocaleString()} B)` : formatFileSize(file.size),
      mono: true,
    },
  ]
  if (file.mtimeMs) rows.push({ label: t("preview.meta.modified"), value: formatModifiedTime(file.mtimeMs) })
  if (file.path) rows.push({ label: t("preview.meta.path"), value: shortPath(file.path, home), mono: true })

  return (
    <div className="w-[min(26rem,calc(100vw-6.5rem))] overflow-hidden rounded-2xl border bg-popover p-6 text-popover-foreground shadow-2xl max-sm:w-[calc(100vw-2rem)]">
      <div className="flex items-start gap-3.5">
        <div className="flex size-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border bg-muted/50">
          <FileIcon className="size-4 text-muted-foreground" />
          {ext && <span className="font-mono text-[9px] leading-none font-semibold text-muted-foreground">{ext}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 break-all text-sm leading-snug font-medium">{file.name}</div>
          <div className="mt-1 text-xs text-muted-foreground">{t("preview.binaryHint")}</div>
        </div>
      </div>
      <dl className="mt-5 grid gap-2.5 rounded-xl border bg-muted/30 p-3.5 text-xs">
        {rows.map((r) => (
          <div key={r.label} className="grid grid-cols-[5rem_1fr] items-baseline gap-2">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className={r.mono ? "break-all font-mono text-[11.5px] select-text" : "break-words select-text"}>{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function MediaPreview() {
  const live = activePreview.value
  const [shown, setShown] = useState<ActivePreview | null>(live)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    if (live) {
      setShown(live)
      setClosing(false)
      return
    }
    if (!shown) return
    setClosing(true)
    const timer = setTimeout(() => {
      setShown(null)
      setClosing(false)
    }, CLOSE_MS)
    return () => clearTimeout(timer)
  }, [live])

  if (!shown) return null
  const animState: "open" | "closing" = closing ? "closing" : "open"
  const vars = stageVars(shown.origin)
  const title =
    shown.content.kind === "image"
      ? shown.content.alt || t("common.image")
      : shown.content.kind === "loading"
        ? shown.content.name
        : shown.content.file.name

  return (
    <DialogPrimitive.Root open={!!shown} onOpenChange={(open) => !open && closeMediaPreview()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-preview-state={animState}
          className="preview-backdrop fixed inset-0 z-50 bg-black/65 backdrop-blur-xs"
        />
        <DialogPrimitive.Content
          onClick={(e) => {
            if (e.target === e.currentTarget) closeMediaPreview()
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-6 outline-none max-sm:p-4"
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
          <div
            key={shown.id}
            data-preview-state={animState}
            style={vars as any}
            className="preview-stage relative inline-flex max-h-full max-w-full items-center justify-center"
          >
            <CloseCircle state={animState} onClose={closeMediaPreview} />
            {shown.content.kind === "image" ? (
              <img
                src={shown.content.src}
                alt={shown.content.alt ?? ""}
                referrerPolicy="no-referrer"
                className="block h-auto max-h-[calc(100dvh-6.5rem)] w-auto max-w-[min(calc(100vw-6.5rem),72rem)] rounded-2xl object-contain shadow-2xl ring-1 ring-white/15 select-none max-sm:max-w-[calc(100vw-2rem)]"
              />
            ) : shown.content.kind === "loading" ? (
              <div className="flex items-center gap-3 rounded-2xl border bg-popover px-6 py-5 text-sm text-muted-foreground shadow-2xl">
                <Spinner className="size-4" />
                <span className="max-w-64 truncate">{shown.content.name || t("preview.loading")}</span>
              </div>
            ) : shown.content.file.kind === "text" ? (
              <TextPreviewCard file={shown.content.file} />
            ) : (
              <BinaryPreviewCard file={shown.content.file} />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
