// Transcript messages, their actions and expandable reasoning.
import { RevealedText } from "./revealed-text"
import { Markdown } from "./markdown"
import type { ComponentChildren } from "preact"
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks"
import { BrainIcon, ChevronDownIcon, ChevronRightIcon, CopyIcon, FileIcon, GitBranchIcon, PencilIcon, CheckIcon } from "lucide-react"
import type { ImageBlock, StoredMessage, UserMsg } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { openImagePreview, openSessionFilePreview } from "@/lib/file-preview"
import { clockTime } from "@/lib/format"
import { isTouch } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { stepChevron, stepGuide, stepRow } from "./step-row"
import { Fold } from "./fold"
import { ImageSessionContext, useImageSrc } from "./use-image-src"
export { AssistantMeta, type TurnStats, type ReplyMeta } from "./reply-meta"
export { MergeNote, CompactionDivider } from "./dividers"

/** Optical glyph match to AddMenu's PlusIcon (Plus spans 14/24 of viewBox; Copy/Info/Pencil span 20/24). */
export const msgActionIcon = "size-[12.5px] pointer-coarse:size-[13px]"

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("common.copy")}
          onClick={() => {
            navigator.clipboard.writeText(text)
            setDone(true)
            setTimeout(() => setDone(false), 1200)
          }}
        >
          {done ? <CheckIcon className={msgActionIcon} /> : <CopyIcon className={msgActionIcon} />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t("common.copy")}</TooltipContent>
    </Tooltip>
  )
}

/** The runner appends one "[Attached file]" block per file to the text the model sees. The transcript shows chips instead. */
const ATTACHED_BLOCK = /\n*\[Attached file\]\n- path: [\s\S]*$/

export function userText(m: UserMsg): string {
  const display = (m as any).display
  if (display) return display
  const raw =
    typeof m.content === "string"
      ? m.content
      : m.content
          .filter((c) => c.type === "text")
          .map((c: any) => c.text)
          .join("\n")
  return m.files?.length ? raw.replace(ATTACHED_BLOCK, "") : raw
}

function userImages(m: UserMsg) {
  if (typeof m.content === "string") return []
  return m.content.flatMap((c, index) => (c.type === "image" ? [{ block: c, index }] : []))
}

function UserImage({ seq, block, index }: { seq: number; block: ImageBlock; index: number }) {
  const src = useImageSrc(block, { seq, index })
  return (
    <button
      type="button"
      onClick={(e) => src && openImagePreview(src, undefined, e.currentTarget)}
      className="size-20 shrink-0 overflow-hidden rounded-xl border bg-muted/40 transition-opacity hover:opacity-90"
    >
      {src && <img src={src} className="size-full object-cover" />}
    </button>
  )
}

function fileExt(name: string): string | null {
  const dot = name.lastIndexOf(".")
  if (dot <= 0 || dot === name.length - 1) return null
  const ext = name.slice(dot + 1).toUpperCase()
  return ext.length <= 5 ? ext : null
}

/** Taller than this and a message folds, showing a fade and "Show more". */
const FOLD_PX = 240
/** Folding is skipped when it would hide less than this: a button to reveal two lines isn't worth it. */
const FOLD_SLACK_PX = 32

function Foldable({ children }: { children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [tall, setTall] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // scrollHeight is the natural height whether or not the fold is applied, so this can't flip back and forth
    const measure = () => setTall(el.scrollHeight > FOLD_PX + FOLD_SLACK_PX)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const folded = tall && !open
  return (
    <>
      <div ref={ref} className={cn("relative", folded && "overflow-hidden")} style={folded ? { maxHeight: FOLD_PX } : undefined}>
        {children}
        {folded && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-muted to-transparent" />}
      </div>
      {tall && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mt-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground pointer-coarse:min-h-10"
        >
          <ChevronDownIcon className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          {open ? t("msg.showLess") : t("msg.showMore")}
        </button>
      )}
    </>
  )
}

export function UserMessage({
  stored,
  canEdit,
  onEdit,
  onFork,
}: {
  stored: StoredMessage
  canEdit: boolean
  onEdit: (seq: number, text: string) => void
  onFork: (seq: number) => void
}) {
  const m = stored.message as UserMsg
  const text = userText(m)
  const images = userImages(m)
  const isCommand = !!(m as any).display
  const sessionId = useContext(ImageSessionContext)
  // A finger has no hover: on touch screens the actions stay folded away until the bubble is tapped.
  const [shown, setShown] = useState(false)
  return (
    <div className="group/user relative flex flex-col items-end gap-1">
      {(images.length > 0 || (m.files && m.files.length > 0)) && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
          {images.map(({ block, index }) => (
            <UserImage key={`img-${index}`} seq={stored.seq} block={block} index={index} />
          ))}
          {m.files?.map((f, i) => {
            const ext = fileExt(f.name)
            return (
              <button
                key={`file-${i}`}
                type="button"
                title={f.name}
                onClick={(e) => openSessionFilePreview({ sessionId, seq: stored.seq, index: i, attachment: f }, e.currentTarget)}
                className="flex size-20 shrink-0 flex-col justify-between overflow-hidden rounded-xl border bg-muted/40 p-2 text-left transition-opacity hover:opacity-90"
              >
                <div className="flex items-center justify-between gap-1">
                  <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                  {ext && <span className="rounded bg-muted px-1 py-0.5 font-mono text-[9px] leading-none font-medium text-muted-foreground">{ext}</span>}
                </div>
                <span className="line-clamp-2 break-all text-[11px] leading-tight text-foreground/90">{f.name}</span>
              </button>
            )
          })}
        </div>
      )}
      {text && (
        <div
          data-quotable
          onClick={isTouch ? () => { if (!window.getSelection()?.toString()) setShown(!shown) } : undefined}
          className={cn(
            "max-w-[85%] min-w-0 rounded-2xl bg-muted px-4 py-2.5 text-[0.875rem] pointer-coarse:text-base leading-relaxed break-words select-text",
            isCommand && "font-mono text-[13px] pointer-coarse:text-sm whitespace-pre-wrap",
          )}
        >
          {/* The same Markdown as replies, keeping the line breaks the user typed. Commands stay literal. */}
          <Foldable>{isCommand ? text : <Markdown text={text} breaks className="markdown-bubble" />}</Foldable>
        </div>
      )}
      <div
        data-msg-actions
        className={cn(
          "flex items-center gap-0.5 pr-2 text-muted-foreground opacity-0 transition-opacity group-hover/user:opacity-100 pointer-coarse:pr-[2px] pointer-coarse:opacity-100",
          !shown && "pointer-coarse:hidden",
          // Hover-only with a mouse: drawn in the gap under the bubble, so the space after a prompt matches the space before it.
          "focus-within:opacity-100 pointer-fine:absolute pointer-fine:top-full pointer-fine:right-0 pointer-fine:z-10 pointer-fine:mt-0.5",
        )}
      >
        <span className="mr-1 text-xs tabular-nums">{clockTime(m.timestamp)}</span>
        <CopyButton text={text} />
        {canEdit && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("msg.editResend")} onClick={() => onEdit(stored.seq, text)}>
                <PencilIcon className={msgActionIcon} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("msg.editResend")}</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t("msg.fork")} onClick={() => onFork(stored.seq)}>
              <GitBranchIcon className={msgActionIcon} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("msg.fork")}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

/** Reasoning, as the ai-elements Trace draws it: a muted line that brightens on hover, its chevron right after
 *  the title, and the text under a guide line that opens by height. */
export function Thinking({ text, streaming, defaultOpen = false }: { text: string; streaming: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const firstLine = text.trim().split("\n").filter(Boolean).pop()?.slice(0, 120) ?? ""
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(stepRow, "text-muted-foreground hover:text-foreground")}>
        <BrainIcon className="size-3.5 shrink-0" />
        <span className={cn("shrink-0", streaming && "text-shimmer")}>{streaming ? t("msg.thinking") : t("msg.thoughts")}</span>
        <ChevronRightIcon className={cn(stepChevron, open && "rotate-90")} />
        {!open && streaming && <span className="min-w-0 truncate text-xs opacity-70">{firstLine}</span>}
      </button>
      <Fold open={open} className={cn("mt-1 mb-1", stepGuide)}>
        <RevealedText text={text} streaming={streaming} className="text-[13px] pointer-coarse:text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground select-text" />
      </Fold>
    </div>
  )
}

export { ErrorCard } from "./error-card"
