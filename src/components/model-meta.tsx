// One model's facts in a list row: its context window, then what it reads (and whether it reasons) and what it
// writes, as icons: "1.05M  🧠🖼️📄 → 🔤". Models saved before the catalog carried modalities fall back to vision.
// The icons are shared with the modality picker in the model dialog.
import type { ComponentChildren } from "preact"
import { ArrowRightIcon, AudioLinesIcon, BrainIcon, FileTextIcon, ImageIcon, TypeIcon, VideoIcon } from "lucide-react"
import type { Modalities, ModelConfig } from "@shared/protocol"
import { formatTokens } from "@/lib/format"
import { t, type MessageKey } from "@/lib/i18n"

export const MODALITY_ICONS: Record<string, typeof TypeIcon> = { text: TypeIcon, image: ImageIcon, file: FileTextIcon, audio: AudioLinesIcon, video: VideoIcon }

function Icon({ kind }: { kind: string }) {
  const I = kind === "reasoning" ? BrainIcon : MODALITY_ICONS[kind]
  if (!I) return null
  const label = t(kind === "reasoning" ? "picker.reasoning" : (`modality.${kind}` as MessageKey))
  return <I className={ICON} aria-label={label}><title>{label}</title></I>
}

/** 11px boxes: a lucide glyph fills about three quarters of its box, which matches the digits' cap height at 11px. */
const ICON = "size-[11px] shrink-0"

/** `children` lead the same muted line, e.g. the model id in Settings. */
export function ModelMeta({ m, children }: { m: ModelConfig; children?: ComponentChildren }) {
  const { input, output } = modalitiesOf(m)
  return (
    // The number's box is trimmed to its cap height, so centring lines up the digits with the icons rather than
    // the line box (which carries descender space and sat the digits higher).
    <div className="flex h-4 min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
      {children}
      <span className="shrink-0 leading-none tabular-nums [text-box:trim-both_cap_alphabetic]">{formatTokens(m.contextWindow)}</span>
      <span className="flex shrink-0 items-center gap-0.5">
        {m.reasoning && <Icon kind="reasoning" />}
        {input.map((k) => <Icon key={k} kind={k} />)}
        <ArrowRightIcon className={`mx-0.5 opacity-60 ${ICON}`} aria-hidden="true" />
        {output.map((k) => <Icon key={k} kind={k} />)}
      </span>
    </div>
  )
}

/** A model's modalities, or the old vision flag's equivalent for one saved before they were tracked. */
export function modalitiesOf(m: { modalities?: Modalities | null; vision: boolean }): Modalities {
  return {
    input: m.modalities?.input.length ? m.modalities.input : m.vision ? ["text", "image"] : ["text"],
    output: m.modalities?.output.length ? m.modalities.output : ["text"],
  }
}
