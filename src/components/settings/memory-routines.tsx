// Background memory routines (Journal & Governance) + A/B telemetry summary under Settings > Memory.
import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { ExternalLinkIcon, PlayIcon } from "lucide-react"
import { toast } from "sonner"
import type { AppSettings, MemoryMetricsSummary, RoutineInfo } from "@shared/protocol"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import { ModelPicker } from "@/components/chat/pickers"
import { Panel, Row, Section } from "./layout"
import { relativeTime } from "@/lib/format"
import { t } from "@/lib/i18n"
import { memoryRev, routinesRev } from "@/lib/application/state"
import { save } from "./fields"

export function MemoryRoutines({ s }: { s: AppSettings }) {
  const [routines, setRoutines] = useState<RoutineInfo[]>([])
  const [metrics, setMetrics] = useState<MemoryMetricsSummary | null>(null)
  const [runningId, setRunningId] = useState<string | null>(null)

  useEffect(() => {
    invoke(Events["routines.list"]).then(setRoutines).catch(() => {})
    invoke(Events["memory.metrics"], { days: 30 }).then(setMetrics).catch(() => {})
  }, [routinesRev.value, memoryRev.value, s.memoryJournalBeta])

  const [routineProvider, routineModel] = s.memoryRoutineModel.includes("::") ? s.memoryRoutineModel.split("::", 2) : ["", ""]

  const triggerRun = async (id: string) => {
    setRunningId(id)
    try {
      await invoke(Events["routines.runNow"], { id })
      toast.success(t("memory.routineStarted"))
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setRunningId(null)
    }
  }

  return (
    <div className="grid gap-8">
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
        </Panel>
        {routines.length > 0 && (
          <Panel>
            {routines.map((r) => (
              <Row
                key={r.id}
                label={
                  <span className="flex flex-wrap items-center gap-2">
                    {r.name}
                    {r.running && <Spinner />}
                    {r.lastRun && (
                      <Badge variant="outline" className="text-[10px] font-normal">
                        {r.lastRun.status}
                      </Badge>
                    )}
                  </span>
                }
                desc={
                  r.lastRun
                    ? `${relativeTime(r.lastRun.startedAt)}${r.lastRun.usageCost ? ` · $${r.lastRun.usageCost.toFixed(4)}` : ""}${r.lastRun.outputSummary ? ` — ${r.lastRun.outputSummary.slice(0, 120)}` : r.lastRun.skippedReason ? ` (${r.lastRun.skippedReason})` : ""}`
                    : t("memory.routineNeverRan")
                }
              >
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" disabled={!!r.running || runningId === r.id} onClick={() => triggerRun(r.id)}>
                    <PlayIcon />
                    {t("memory.routineRunNow")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => invoke(Events["navigation.openSession"], r.sessionId)}
                    title={t("memory.routineOpenSession")}
                  >
                    <ExternalLinkIcon />
                  </Button>
                </div>
              </Row>
            ))}
          </Panel>
        )}
      </Section>

      {metrics && (
        <Section
          title={t("memory.metricsTitle")}
          desc={t("memory.metricsDesc")}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void invoke(Events["exports.downloadText"], { filename: "kestrel-memory-metrics.json", content: JSON.stringify(metrics, null, 2) })
              }}
            >
              {t("memory.metricsExport")}
            </Button>
          }
        >
          <Panel>
            <Row
              label={t("memory.metricsAdoption")}
              desc={`Recall: ${metrics.turns.withRecall}/${metrics.turns.total} turns (${Math.round(metrics.turns.adoptionRate * 100)}%) · avg ${metrics.turns.avgRecallMs}ms · cache ${Math.round(metrics.turns.cacheReadRatio * 100)}%`}
            />
            <Row
              label={t("memory.metricsChannels")}
              desc={metrics.recallChannels.map((c) => `${c.channel}: ${c.opens}/${c.impressions} (${Math.round(c.ctr * 100)}%)`).join(" · ")}
            />
            <Row
              label={t("memory.metricsSearchWrites")}
              desc={`memory_search=${metrics.search.memorySearches}, session_search=${metrics.search.sessionSearches}, fallback=${metrics.search.fallbackCount} · writes=${metrics.writes.total} (errors=${metrics.writes.validationErrors})`}
            />
            <Row
              label={t("memory.metricsCorpus")}
              desc={`notes=${metrics.corpus.total} (avg ${metrics.corpus.avgContentChars}ch, dormant=${metrics.corpus.dormantCount}) · routines=${metrics.routines.succeeded}/${metrics.routines.totalRuns} ($${metrics.routines.totalCost.toFixed(4)})`}
            />
          </Panel>
        </Section>
      )}
    </div>
  )
}
