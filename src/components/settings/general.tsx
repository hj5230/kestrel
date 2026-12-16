// Settings > General: language, appearance (theme, fonts, size, width), defaults for new sessions, sending and cues.
import { Events, invoke } from "@/lib/application"
import type { AppSettings } from "@shared/protocol"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Panel, Row, Section } from "@/components/settings/layout"
import { CwdPicker, ModelPicker, PermissionPicker, ThinkingPicker } from "@/components/chat/pickers"
import { VIEWS } from "@/components/chat/view-picker"
import { shortPath } from "@/lib/format"
import { t, type MessageKey } from "@/lib/i18n"
import { appInfo, enabledModels } from "@/lib/application/state"
import { isDesktopApp, isMobileApp, isTouch } from "@/lib/platform"
import { UI_SCALES } from "@/lib/appearance"
import { save } from "./fields"

/** A row of choices; the value is one of `options`, labelled `${prefix}.${option}`. */
function Choice<T extends string>({ value, options, prefix, onChange }: { value: T; options: readonly T[]; prefix: string; onChange: (v: T) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={value} onValueChange={(v) => v && onChange(v as T)}>
      {options.map((o) => (
        <ToggleGroupItem key={o} value={o} className="px-3">
          {t(`${prefix}.${o}` as MessageKey)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function BetaRow({ label, info, checked, onChange }: { label: MessageKey; info: MessageKey; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row
      label={
        <span className="inline-flex items-center gap-1.5">
          {t(label)}
          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">Beta</Badge>
        </span>
      }
      info={t(info)}
    >
      <Switch checked={checked} onCheckedChange={onChange} />
    </Row>
  )
}

export function General({ s }: { s: AppSettings }) {
  return (
    <div className="grid gap-8">
      <Section title={t("settings.appearance")}>
        <Panel>
          <Row label={t("settings.language")}>
            <Select value={s.language} onValueChange={(v) => save({ language: v as AppSettings["language"] })}>
              <SelectTrigger size="sm" className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="zh-CN">简体中文</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label={t("settings.theme")}>
            <Choice value={s.theme} options={["system", "light", "dark"] as const} prefix="settings.theme" onChange={(v) => save({ theme: v })} />
          </Row>
          <Row label={t("settings.font")}>
            <Choice value={s.font} options={["google", "system", "serif"] as const} prefix="settings.font" onChange={(v) => save({ font: v })} />
          </Row>
          <Row label={t("settings.codeFont")}>
            <Choice value={s.codeFont} options={["google", "system"] as const} prefix="settings.codeFont" onChange={(v) => save({ codeFont: v })} />
          </Row>
          <Row label={t("settings.uiScale")} info={isDesktopApp ? t("settings.uiScaleDesc") : undefined}>
            <Select value={String(s.uiScale)} onValueChange={(v) => save({ uiScale: Number(v) })}>
              <SelectTrigger size="sm" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {UI_SCALES.map((z) => (
                  <SelectItem key={z} value={String(z)}>
                    {Math.round(z * 100)}%
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {!isMobileApp && (
            <Row label={t("settings.transcriptWidth.label")}>
              <Choice value={s.transcriptWidth} options={["narrow", "wide", "full"] as const} prefix="settings.transcriptWidth" onChange={(v) => save({ transcriptWidth: v })} />
            </Row>
          )}
        </Panel>
      </Section>
      <Section title={t("settings.defaults")} desc={t("settings.defaultsDesc")}>
        <Panel>
          <Row label={t("settings.cwd")}>
            <CwdPicker value={shortPath(s.defaultCwd, appInfo.value?.home)} onChange={(v) => save({ defaultCwd: v })} field />
          </Row>
          <Row label={t("settings.model")}>
            <ModelPicker providerId={s.defaultProviderId} modelId={s.defaultModelId} onChange={(p, m) => save({ defaultProviderId: p, defaultModelId: m })} field />
          </Row>
          <Row label={t("settings.thinking")}>
            <ThinkingPicker value={s.defaultThinking} choices={enabledModels.value.find((m) => m.providerId === s.defaultProviderId && m.id === s.defaultModelId)?.efforts ?? []} onChange={(v) => save({ defaultThinking: v })} field />
          </Row>
          <Row label={t("settings.permission")}>
            <PermissionPicker value={s.defaultPermissionMode} onChange={(v) => save({ defaultPermissionMode: v })} field />
          </Row>
        </Panel>
      </Section>
      <Section title={t("settings.chat")}>
        <Panel>
          {/* A software keyboard's return key always inserts a newline; this only applies to hardware keyboards. */}
          {!isTouch && (
            <Row label={t("settings.sendKey")}>
              <Select value={s.sendKey} onValueChange={(v) => save({ sendKey: v as any })}>
                <SelectTrigger size="sm" className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="enter">{t("settings.sendEnter")}</SelectItem>
                  <SelectItem value="mod-enter">{t("settings.sendMod")}</SelectItem>
                </SelectContent>
              </Select>
            </Row>
          )}
          <Row label={t("settings.transcriptView")} info={t("settings.transcriptViewDesc")}>
            <Select value={s.transcriptView} onValueChange={(v) => save({ transcriptView: v as AppSettings["transcriptView"] })}>
              <SelectTrigger size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VIEWS.map((v) => (
                  <SelectItem key={v.value} value={v.value}>
                    {t(`view.${v.value}` as MessageKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label={t("settings.richWebMedia")} info={t("settings.richWebMediaDesc")}>
            <Switch checked={s.richWebMedia} onCheckedChange={(v) => save({ richWebMedia: v })} />
          </Row>
          <Row label={t("settings.notify")} info={t("settings.notifyDesc")}>
            <Switch checked={s.notifyOnFinish} onCheckedChange={(v) => save({ notifyOnFinish: v })} />
          </Row>
          <Row label={t("settings.sounds")} info={t("settings.soundsDesc")}>
            <Switch
              checked={s.soundEnabled}
              onCheckedChange={(v) => {
                save({ soundEnabled: v })
                if (v) invoke(Events["feedback.preview"])
              }}
            />
          </Row>
          {isMobileApp && (
            <Row label={t("settings.haptics")} info={t("settings.hapticsDesc")}>
              <Switch checked={s.hapticsEnabled} onCheckedChange={(v) => save({ hapticsEnabled: v })} />
            </Row>
          )}
        </Panel>
      </Section>
      <Section title={t("settings.beta")} desc={t("settings.betaDesc")}>
        <Panel>
          <BetaRow label="settings.visualBeta" info="settings.visualBetaDesc" checked={s.visualBeta} onChange={(v) => save({ visualBeta: v })} />
          <BetaRow label="settings.subagentsBeta" info="settings.subagentsBetaDesc" checked={s.subagentsBeta} onChange={(v) => save({ subagentsBeta: v })} />
          <BetaRow label="settings.browserBeta" info="settings.browserBetaDesc" checked={s.browserBeta} onChange={(v) => save({ browserBeta: v })} />
          {s.browserBeta && (
            <>
              <Row label={t("settings.browserMode")} info={t("settings.browserModeDesc")}>
                <Choice value={s.browserMode} options={["managed", "attach"] as const} prefix="settings.browserMode" onChange={(v) => save({ browserMode: v })} />
              </Row>
              {s.browserMode === "managed" && (
                <Row label={t("settings.browserHeadless")} info={t("settings.browserHeadlessDesc")}>
                  <Switch checked={s.browserHeadless} onCheckedChange={(v) => save({ browserHeadless: v })} />
                </Row>
              )}
            </>
          )}
          <BetaRow label="settings.memoryJournalBeta" info="settings.memoryJournalBetaDesc" checked={s.memoryJournalBeta} onChange={(v) => save({ memoryJournalBeta: v })} />
        </Panel>
      </Section>
    </div>
  )
}
