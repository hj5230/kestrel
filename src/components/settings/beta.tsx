// Settings > General > Experimental: general beta toggles plus dedicated cards for Browser use and Computer use.
import { useEffect, useState } from "preact/hooks"
import { Events, invoke } from "@/lib/application"
import type { AppSettings, ComputerStatus } from "@shared/protocol"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Panel, Row, Section } from "@/components/settings/layout"
import { t, type MessageKey } from "@/lib/i18n"
import { isMobileApp } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { ModelRow, save } from "./fields"

function BetaRow({
  label,
  info,
  desc,
  checked,
  onChange,
}: {
  label: MessageKey
  info: MessageKey
  desc?: preact.ComponentChildren
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <Row
      label={
        <span className="inline-flex items-center gap-1.5">
          {t(label)}
          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
            Beta
          </Badge>
        </span>
      }
      info={t(info)}
      desc={desc}
    >
      <Switch checked={checked} onCheckedChange={onChange} />
    </Row>
  )
}

function ComputerUseCard({ s }: { s: AppSettings }) {
  const [status, setStatus] = useState<ComputerStatus | null>(null)
  const [granting, setGranting] = useState(false)

  const refresh = () => {
    invoke(Events["computer.status"]).then(setStatus).catch(() => setStatus(null))
  }

  useEffect(() => {
    if (s.computerBeta) refresh()
  }, [s.computerBeta, s.computerDriverPath])

  const grant = async () => {
    setGranting(true)
    try {
      await invoke(Events["computer.grantPermissions"])
      setTimeout(refresh, 1500)
    } finally {
      setGranting(false)
    }
  }

  const missing = status !== null && !status.path
  const permDesc = !status
    ? null
    : missing
      ? t("settings.computerDriverMissing")
      : status.permissions === "granted"
        ? t("settings.computerPermsReady", { version: status.version ?? "?" })
        : status.permissions === "missing"
          ? t("settings.computerPermsMissing")
          : t("settings.computerPermsUnknown", { version: status.version ?? "?" })

  return (
    <Panel>
      <BetaRow label="settings.computerBeta" info="settings.computerBetaDesc" checked={s.computerBeta} onChange={(v) => save({ computerBeta: v })} />
      {s.computerBeta && permDesc && (
        <Row
          label={t("settings.computerPerms")}
          info={t("settings.computerPermsDesc")}
          desc={<span className={cn("block text-xs", (missing || status?.permissions === "missing") && "text-warning")}>{permDesc}</span>}
        >
          {!isMobileApp && status?.path && status.permissions !== "granted" && (
            <Button variant="outline" size="sm" disabled={granting} onClick={() => void grant()}>
              {t("settings.computerGrant")}
            </Button>
          )}
        </Row>
      )}
    </Panel>
  )
}

export function BetaSection({ s }: { s: AppSettings }) {
  return (
    <Section title={t("settings.beta")} desc={t("settings.betaDesc")}>
      <Panel>
        <BetaRow label="settings.visualBeta" info="settings.visualBetaDesc" checked={s.visualBeta} onChange={(v) => save({ visualBeta: v })} />
        <BetaRow label="settings.subagentsBeta" info="settings.subagentsBetaDesc" checked={s.subagentsBeta} onChange={(v) => save({ subagentsBeta: v })} />
        <BetaRow label="settings.memoryJournalBeta" info="settings.memoryJournalBetaDesc" checked={s.memoryJournalBeta} onChange={(v) => save({ memoryJournalBeta: v })} />
      </Panel>
      <Panel>
        <BetaRow label="settings.suggestionsBeta" info="settings.suggestionsBetaDesc" checked={s.suggestionsBeta} onChange={(v) => save({ suggestionsBeta: v })} />
        {s.suggestionsBeta && (
          <ModelRow
            label={t("settings.suggestionModel")}
            info={t("settings.suggestionModelDesc")}
            value={s.suggestionModel}
            none={t("settings.titleSame")}
            onChange={(v) => save({ suggestionModel: v })}
          />
        )}
      </Panel>
      <Panel>
        <BetaRow label="settings.browserBeta" info="settings.browserBetaDesc" checked={s.browserBeta} onChange={(v) => save({ browserBeta: v })} />
        {s.browserBeta && (
          <>
            <Row label={t("settings.browserMode")} info={t("settings.browserModeDesc")}>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={s.browserMode}
                onValueChange={(v) => v && save({ browserMode: v as AppSettings["browserMode"] })}
              >
                {(["managed", "attach"] as const).map((o) => (
                  <ToggleGroupItem key={o} value={o} className="px-3">
                    {t(`settings.browserMode.${o}` as MessageKey)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Row>
            {s.browserMode === "managed" && (
              <Row label={t("settings.browserHeadless")} info={t("settings.browserHeadlessDesc")}>
                <Switch checked={s.browserHeadless} onCheckedChange={(v) => save({ browserHeadless: v })} />
              </Row>
            )}
          </>
        )}
      </Panel>
      <ComputerUseCard s={s} />
    </Section>
  )
}
