// Top controls for Settings > Memory (enable toggle, auto-save, embedding/reranker link).
import { Events, invoke } from "@/lib/application"
import { ArrowRightIcon } from "lucide-react"
import { toast } from "sonner"
import type { AppSettings } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Panel, Row, Section } from "./layout"
import { t } from "@/lib/i18n"
export { HistorySettings } from "./history-settings"
export { MemoryNotes } from "./memory-notes"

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
