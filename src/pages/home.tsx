import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { ArrowRightIcon, KeyRoundIcon } from "lucide-react"
import type { PermissionMode, ThinkingLevel } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/page-header"
import { Composer, type Attachment } from "@/components/chat/composer"
import { ModelControl, PermissionPicker } from "@/components/chat/pickers"
import { type StagedFile } from "@/lib/api"
import { shortPath } from "@/lib/format"
import { appInfo, draftKeyForHost, enabledModels, findModel, settings } from "@/lib/application/state"
import { t, type MessageKey } from "@/lib/i18n"

/** A line that changes each visit, leaning on the time of day half the time. */
function pickGreeting(): string {
  const h = new Date().getHours()
  const part = h >= 5 && h < 12 ? "morning" : h < 18 && h >= 12 ? "afternoon" : h >= 18 && h < 23 ? "evening" : "night"
  const pool = t(Math.random() < 0.5 ? (`home.greet.${part}` as MessageKey) : "home.greet.any").split("|")
  return pool[Math.floor(Math.random() * pool.length)]
}

function Greeting() {
  const [text] = useState(pickGreeting)
  // Letters settle in one after another; the heading itself carries the text for screen readers.
  return (
    <h1 aria-label={text} className="text-2xl font-semibold tracking-tight">
      {[...text].map((ch, i) => (
        <span key={i} aria-hidden="true" className="greet-char" style={{ animationDelay: `${Math.min(i * 22, 600)}ms` }}>
          {ch}
        </span>
      ))}
    </h1>
  )
}

export function HomeView() {
  const s = settings.value!
  const home = appInfo.value?.home
  const firstModel = enabledModels.value[0]
  const [cwd, setCwd] = useState(shortPath(s.defaultCwd, home))
  const [model, setModel] = useState(() => {
    const def = enabledModels.value.find((m) => m.providerId === s.defaultProviderId && m.id === s.defaultModelId)
    return def ? { providerId: def.providerId, modelId: def.id } : firstModel ? { providerId: firstModel.providerId, modelId: firstModel.id } : { providerId: "", modelId: "" }
  })
  const [thinking, setThinking] = useState<ThinkingLevel>(s.defaultThinking)
  const [perm, setPerm] = useState<PermissionMode>(s.defaultPermissionMode)

  useEffect(() => {
    setCwd(shortPath(s.defaultCwd, home))
  }, [s.defaultCwd, home])

  useEffect(() => {
    const def = enabledModels.value.find((m) => m.providerId === s.defaultProviderId && m.id === s.defaultModelId)
    if (def) {
      setModel({ providerId: def.providerId, modelId: def.id })
      return
    }
    const stillEnabled = enabledModels.value.some((m) => m.providerId === model.providerId && m.id === model.modelId)
    if (!stillEnabled) {
      setModel(firstModel ? { providerId: firstModel.providerId, modelId: firstModel.id } : { providerId: "", modelId: "" })
    }
  }, [s.defaultProviderId, s.defaultModelId, enabledModels.value])

  useEffect(() => {
    setThinking(s.defaultThinking)
  }, [s.defaultThinking])

  useEffect(() => {
    setPerm(s.defaultPermissionMode)
  }, [s.defaultPermissionMode])

  const noModels = enabledModels.value.length === 0

  const start = (text: string, images: Attachment[], files: StagedFile[]) =>
    invoke(Events["sessions.start"], { cwd, ...model, thinking, permissionMode: perm }, { text, images, files })

  return (
    <div className="flex h-full flex-col">
      <PageHeader bordered={false} />
      <div data-composer-pane className="relative flex min-h-0 flex-1 flex-col">
        <div data-keyboard-follow className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-y-auto px-6 text-center">
          <Greeting />
          {noModels && (
            <div className="mt-6 flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
              <KeyRoundIcon className="size-6 text-muted-foreground" />
              <div className="text-sm font-medium">{t("home.noModels")}</div>
              <div className="max-w-sm text-xs text-muted-foreground">{t("home.noModelsDesc")}</div>
              <Button onClick={() => (invoke(Events["navigation.go"], { name: "settings", tab: "providers" }))}>
                {t("home.addProvider")}
                <ArrowRightIcon />
              </Button>
            </div>
          )}
        </div>
        {!noModels && (
          <div data-keyboard-dock className="mx-auto w-full max-w-(--transcript-width) shrink-0 px-4 pb-[max(0px,calc(var(--safe-bottom)-1.25rem))] md:px-6">
            <Composer
              cwd={cwd}
              autoFocus
              draftKey={draftKeyForHost("home")}
              vision={findModel(model.providerId, model.modelId)?.vision ?? true}
              onSubmit={start}
              placeholder={t("home.placeholder")}
              folder={{ value: cwd, onChange: setCwd }}
              toolbarStart={<PermissionPicker value={perm} onChange={setPerm} />}
              toolbarEnd={
                <ModelControl
                  providerId={model.providerId}
                  modelId={model.modelId}
                  onChange={(providerId, modelId) => setModel({ providerId, modelId })}
                  thinking={thinking}
                  onThinking={setThinking}
                />
              }
            />
          </div>
        )}
      </div>
    </div>
  )
}
