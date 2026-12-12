// Sandboxed inline HTML visualization card: renders model-authored charts, diagrams, and interactive widgets
// with offline preloaded libraries, live theme sync, auto-height, source toggle, and fullscreen expansion.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks"
import { ChartColumnIcon, CheckIcon, Code2Icon, CopyIcon, EyeIcon, Maximize2Icon, TriangleAlertIcon } from "lucide-react"
import type { ToolCallBlock, VisualDetails, VisualLib } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { buildVisualSrcDoc, loadVisualLibs, readHostTheme } from "@/lib/visual-runtime"
import { highlight } from "@/lib/markdown"
import { t } from "@/lib/i18n"

const MIN_INLINE_HEIGHT = 160
const MAX_INLINE_HEIGHT = 600
const clampInline = (h: number) => Math.max(MIN_INLINE_HEIGHT, Math.min(MAX_INLINE_HEIGHT, Math.ceil(h)))

function VisualFrame({
  id,
  title,
  srcDoc,
  height,
  onHeight,
  onError,
  className,
}: {
  id: string
  title: string
  srcDoc: string
  height?: number
  onHeight?: (h: number) => void
  onError?: (msg: string) => void
  className?: string
}) {
  const ref = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || e.data?.id !== id) return
      if (e.data.type === "kestrel-visual-height" && typeof e.data.height === "number") onHeight?.(e.data.height)
      else if (e.data.type === "kestrel-visual-error" && typeof e.data.message === "string") onError?.(e.data.message)
    }
    window.addEventListener("message", onMsg)
    return () => window.removeEventListener("message", onMsg)
  }, [id, onHeight, onError])

  useEffect(() => {
    const obs = new MutationObserver(() => {
      ref.current?.contentWindow?.postMessage({ type: "kestrel-theme", id, theme: readHostTheme() }, "*")
    })
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    return () => obs.disconnect()
  }, [id])

  return (
    <iframe
      ref={ref}
      sandbox="allow-scripts"
      title={title}
      srcDoc={srcDoc}
      style={height !== undefined ? { height: `${height}px` } : undefined}
      className={className ?? "block w-full border-0 bg-transparent"}
    />
  )
}

export function VisualCard({
  block,
  details,
  error,
  streaming,
}: {
  block: ToolCallBlock
  details?: VisualDetails
  error?: string
  streaming?: boolean
}) {
  const inlineId = useId()
  const modalId = `${inlineId}-modal`
  const [scripts, setScripts] = useState<Partial<Record<VisualLib, string>> | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [runtimeErr, setRuntimeErr] = useState<string | null>(null)
  const [height, setHeight] = useState<number>(details?.height ? clampInline(details.height) : 280)
  const [showSource, setShowSource] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)

  const libsKey = details?.libs.join(",") ?? ""
  useEffect(() => {
    if (!details) return
    let cancelled = false
    setLoadErr(null)
    setRuntimeErr(null)
    loadVisualLibs(details.libs)
      .then((loaded) => { if (!cancelled) setScripts(loaded) })
      .catch((e: any) => { if (!cancelled) setLoadErr(e?.message ?? String(e)) })
    return () => { cancelled = true }
  }, [details?.html, libsKey])

  const title = details?.title || String(block.arguments?.title ?? "") || t("tool.render_visual")
  const initialTheme = useMemo(() => readHostTheme(), [])
  const inlineDoc = useMemo(
    () => (details && scripts ? buildVisualSrcDoc({ id: inlineId, html: details.html, libs: details.libs, scripts, theme: initialTheme }) : null),
    [details, scripts, inlineId, initialTheme],
  )
  const modalDoc = useMemo(
    () => (expanded && details && scripts ? buildVisualSrcDoc({ id: modalId, html: details.html, libs: details.libs, scripts, theme: readHostTheme() }) : null),
    [expanded, details, scripts, modalId],
  )

  if (error) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
        <TriangleAlertIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{error}</span>
      </div>
    )
  }

  if (!details || (streaming && !inlineDoc)) {
    return (
      <div className="overflow-hidden rounded-xl border bg-card/50">
        <div className="flex items-center gap-2 border-b px-3.5 py-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate text-shimmer">{title || t("visual.rendering")}</span>
        </div>
        <div className="h-36 bg-muted/20" />
      </div>
    )
  }

  const shownErr = loadErr || runtimeErr
  const copyHtml = () => {
    navigator.clipboard.writeText(details.html)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card/50">
      <div className="flex items-center gap-2 border-b bg-muted/25 px-3 py-1.5">
        <ChartColumnIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground/90">{title}</span>
        <div className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={showSource ? t("visual.preview") : t("visual.source")} onClick={() => setShowSource((v) => !v)}>
                {showSource ? <EyeIcon /> : <Code2Icon />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{showSource ? t("visual.preview") : t("visual.source")}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={t("common.copy")} onClick={copyHtml}>
                {copied ? <CheckIcon /> : <CopyIcon />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("common.copy")}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={t("visual.expand")} onClick={() => setExpanded(true)}>
                <Maximize2Icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("visual.expand")}</TooltipContent>
          </Tooltip>
        </div>
      </div>
      {shownErr && (
        <div className="flex items-center justify-between gap-2 border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          <span className="min-w-0 truncate">{t("visual.error")}: {shownErr}</span>
          {!showSource && (
            <button type="button" className="shrink-0 underline" onClick={() => setShowSource(true)}>
              {t("visual.source")}
            </button>
          )}
        </div>
      )}
      {showSource ? (
        <pre className="max-h-96 overflow-auto bg-code p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all select-text">
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlight(details.html, "xml") }} />
        </pre>
      ) : inlineDoc ? (
        <VisualFrame
          id={inlineId}
          title={title}
          srcDoc={inlineDoc}
          height={height}
          onHeight={(h) => setHeight(clampInline(h))}
          onError={setRuntimeErr}
        />
      ) : (
        <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
          <Spinner className="size-4" />
        </div>
      )}
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="flex h-[85vh] max-w-[min(92vw,1100px)] flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b px-4 py-3">
            <DialogTitle className="truncate pr-6 text-sm">{title}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-auto">
            {modalDoc && <VisualFrame id={modalId} title={title} srcDoc={modalDoc} className="block h-full min-h-[70vh] w-full border-0 bg-transparent" />}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
