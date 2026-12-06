// What a model reads and writes, as two rows of icon toggles in the model dialog: several can be on at once, and
// each row keeps at least one. Kestrel only consumes text output so far, which the output row's ⓘ says.
import { INPUT_MODALITIES, OUTPUT_MODALITIES, type Modalities } from "@shared/protocol"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { FieldLabel } from "@/components/ui/field"
import { InfoTip } from "@/components/info-tip"
import { MODALITY_ICONS } from "@/components/model-meta"
import { t, type MessageKey } from "@/lib/i18n"

function Row({ label, info, kinds, value, onChange }: { label: string; info?: string; kinds: readonly string[]; value: string[]; onChange: (next: string[]) => void }) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-1.5">
        <FieldLabel>{label}</FieldLabel>
        {info && <InfoTip>{info}</InfoTip>}
      </div>
      <ToggleGroup
        type="multiple"
        variant="outline"
        size="sm"
        className="flex-wrap"
        value={value}
        // Kept in the canonical order, and never empty: a model reads and writes something.
        onValueChange={(next: string[]) => next.length && onChange(kinds.filter((k) => next.includes(k)))}
      >
        {kinds.map((k) => {
          const Icon = MODALITY_ICONS[k]!
          return (
            <ToggleGroupItem key={k} value={k} className="gap-1.5 px-2.5">
              <Icon className="size-3.5" />
              {t(`modality.${k}` as MessageKey)}
            </ToggleGroupItem>
          )
        })}
      </ToggleGroup>
    </div>
  )
}

export function ModalityField({ value, onChange }: { value: Modalities; onChange: (next: Modalities) => void }) {
  return (
    <div className="grid gap-4">
      <Row label={t("models.inputModalities")} kinds={INPUT_MODALITIES} value={value.input} onChange={(input) => onChange({ ...value, input })} />
      <Row
        label={t("models.outputModalities")}
        info={t("models.outputTextOnly")}
        kinds={OUTPUT_MODALITIES}
        value={value.output}
        onChange={(output) => onChange({ ...value, output })}
      />
    </div>
  )
}
