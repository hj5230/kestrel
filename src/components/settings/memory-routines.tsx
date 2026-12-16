// Memory Journals & Governance toggle + default routine model + link to unified Schedule page under Settings > Memory.
import { Events, invoke } from "@/lib/application"
import { ArrowRightIcon } from "lucide-react"
import type { AppSettings } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { ModelPicker } from "@/components/chat/pickers"
import { Panel, Row, Section } from "./layout"
import { t } from "@/lib/i18n"
import { save } from "./fields"

export function MemoryRoutines({ s }: { s: AppSettings }) {
  const [routineProvider, routineModel] = s.memoryRoutineModel.includes("::") ? s.memoryRoutineModel.split("::", 2) : ["", ""]

  return (
    <Section title={t("memory.routinesTitle")} desc={t("memory.routinesDesc")}>
      <Panel>
        <Row label={t("settings.memoryJournalBeta")} info={t("settings.memoryJournalBetaDesc")}>
          <Switch checked={s.memoryJournalBeta} onCheckedChange={(v) => save({ memoryJournalBeta: v })} />
        </Row>
        <Row label={t("memory.routineModel")} info={t("memory.routineModelDesc")}>
          <ModelPicker
            providerId={routineProvider}
            modelId={routineModel}
            onChange={(p, m) => save({ memoryRoutineModel: p && m ? `${p}::${m}` : "" })}
            field
          />
        </Row>
        <Row label={t("schedule.manageInSchedule")} info={t("schedule.manageInScheduleDesc")}>
          <Button size="sm" variant="outline" onClick={() => void invoke(Events["navigation.go"], { name: "schedule" })}>
            {t("nav.schedule")}
            <ArrowRightIcon className="size-3.5" />
          </Button>
        </Row>
      </Panel>
    </Section>
  )
}
