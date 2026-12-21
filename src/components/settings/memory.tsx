// Top controls for Settings > Memory (enable toggle, auto-save, recall thresholds, embedding/reranker link).
import { Events, invoke } from "@/lib/application"
import { ArrowRightIcon } from "lucide-react"
import { toast } from "sonner"
import type { AppSettings } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Panel, Row, Section } from "./layout"
import { save } from "./fields"
import { t } from "@/lib/i18n"
export { HistorySettings } from "./history-settings"
export { MemoryNotes } from "./memory-notes"

function ThresholdControl({
  value,
  disabled,
  onCommit,
}: {
  value: number
  disabled: boolean
  onCommit: (next: number) => void
}) {
  const pct = Math.round(value * 100)
  return (
    <div className="flex items-center gap-3">
      <span className="w-10 text-right font-mono text-xs text-muted-foreground tabular-nums">{value.toFixed(2)}</span>
      <Slider
        className="w-36 sm:w-44"
        min={5}
        max={95}
        step={5}
        disabled={disabled}
        value={[pct]}
        onValueCommit={(v: number[]) => onCommit(Number((v[0] / 100).toFixed(2)))}
      />
    </div>
  )
}

export function MemorySettings({ s }: { s: AppSettings }) {
  return (
    <div className="grid gap-6">
      <Section title={t("memory.title")} desc={t("memory.desc")}>
        <Panel>
          <Row label={t("memory.enable")} info={t("memory.enableDesc")}>
            <Switch checked={s.memoryEnabled} onCheckedChange={(v) => invoke(Events["settings.update"], { memoryEnabled: v }).catch((e) => toast.error(e.message))} />
          </Row>
          <Row label={t("memory.autoSave")} info={t("memory.autoSaveDesc")}>
            <Switch
              checked={s.memoryAutoSave}
              disabled={!s.memoryEnabled}
              onCheckedChange={(v) => invoke(Events["settings.update"], { memoryAutoSave: v }).catch((e) => toast.error(e.message))}
            />
          </Row>
          <Row label={t("memory.minScore")} info={t("memory.minScoreDesc")}>
            <ThresholdControl value={s.memoryMinScore} disabled={!s.memoryEnabled} onCommit={(v) => save({ memoryMinScore: v })} />
          </Row>
          <Row label={t("memory.sessionMinScore")} info={t("memory.sessionMinScoreDesc")}>
            <ThresholdControl value={s.memorySessionMinScore} disabled={!s.memoryEnabled} onCommit={(v) => save({ memorySessionMinScore: v })} />
          </Row>
          <Row label={t("memory.models")} info={t("memory.modelsElsewhere")}>
            <Button variant="outline" size="sm" onClick={() => invoke(Events["navigation.go"], { name: "settings", tab: "plugins" })}>
              {t("memory.configureModels")}
              <ArrowRightIcon />
            </Button>
          </Row>
        </Panel>
      </Section>
    </div>
  )
}
