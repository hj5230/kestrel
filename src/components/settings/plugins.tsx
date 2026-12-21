// Settings > Plugins: external dependencies the agent reaches outside the app (shell, ripgrep, ffmpeg, browser,
// Cua Driver, network proxy, Tavily web search, and Memory Embedding/Reranker models).
import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import type { AppSettings, ComputerStatus } from "@shared/protocol"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Panel, Row, Section } from "@/components/settings/layout"
import { t } from "@/lib/i18n"
import { isWindows } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { save, BlurInput } from "./fields"
import { MemoryModels } from "./memory-models"

export function Plugins({ s }: { s: AppSettings }) {
  return (
    <div className="grid gap-8">
      <Section title={t("settings.localDeps")}>
        <Panel>
          <ToolRows />
          <FfmpegRow s={s} />
          <BrowserRow s={s} />
          <ComputerDriverRow s={s} />
        </Panel>
      </Section>
      <Section title={t("settings.network")}>
        <Panel>
          <Row label={t("settings.proxy")} info={t("settings.proxyDesc")}>
            <Select value={s.proxyMode} onValueChange={(v) => save({ proxyMode: v as AppSettings["proxyMode"] })}>
              <SelectTrigger size="sm" className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="env">{t("settings.proxy.env")}</SelectItem>
                <SelectItem value="none">{t("settings.proxy.none")}</SelectItem>
                <SelectItem value="custom">{t("settings.proxy.custom")}</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          {s.proxyMode === "custom" && (
            <Row label={t("settings.proxyUrl")}>
              <BlurInput className="w-64 font-mono text-xs" placeholder="http://127.0.0.1:7890" value={s.proxyUrl} onCommit={(v) => save({ proxyUrl: v.trim() })} />
            </Row>
          )}
        </Panel>
      </Section>
      <Section title={t("settings.webSearch")}>
        <Panel>
          <Row label={t("settings.tavilyKey")} info={t("settings.tavilyKeyDesc")}>
            <BlurInput
              type="password"
              autoComplete="off"
              spellcheck={false}
              className="w-64 font-mono text-xs"
              placeholder="tvly-…"
              value={s.tavilyApiKey}
              onCommit={(v) => save({ tavilyApiKey: v.trim() })}
            />
          </Row>
        </Panel>
      </Section>
      <MemoryModels s={s} />
    </div>
  )
}

/** The shell and ripgrep are read from this Mac, not set here: a setting that names a program to run would let
 *  whoever can change settings run anything. */
function ToolRows() {
  const [tools, setTools] = useState<{ shell: string; ripgrep: string | null } | null>(null)
  useEffect(() => {
    invoke(Events["tools.status"]).then(setTools).catch(() => setTools(null))
  }, [])
  const found = (path: string | null, missing: string) => (
    <span className={cn("mt-1 block font-mono text-[11px] break-all", !path && "text-warning")}>{path ? t("settings.toolFound", { path }) : missing}</span>
  )
  return (
    <>
      <Row label={t("settings.shell")} info={t("settings.shellDesc")} desc={tools && found(tools.shell, "")} />
      <Row label={t("settings.ripgrep")} info={t("settings.ripgrepDesc")} desc={tools && found(tools.ripgrep, t("settings.rgMissing"))} />
    </>
  )
}

export function FfmpegRow({ s }: { s: AppSettings }) {
  const [status, setStatus] = useState<{ path: string | null; configured: boolean; version: string | null } | null>(null)
  useEffect(() => {
    invoke(Events["media.status"]).then(setStatus).catch(() => setStatus(null))
  }, [s.ffmpegPath])
  const note = !status ? "" : status.path ? t("settings.ffmpegFound", { path: status.path, version: status.version ?? "?" }) : status.configured ? t("settings.ffmpegBad") : t("settings.ffmpegMissing")
  return (
    <Row
      label={t("settings.ffmpeg")}
      info={t("settings.ffmpegDesc")}
      desc={note && <span className={cn("block font-mono text-[11px] break-all", !status?.path && "text-warning")}>{note}</span>}
    >
      <BlurInput className="w-64 font-mono text-xs" placeholder={isWindows ? "C:\\ffmpeg\\bin\\ffmpeg.exe" : "/opt/homebrew/bin/ffmpeg"} spellcheck={false} value={s.ffmpegPath} onCommit={(v) => save({ ffmpegPath: v.trim() })} />
    </Row>
  )
}

function BrowserRow({ s }: { s: AppSettings }) {
  const [status, setStatus] = useState<{ path: string | null; configured: boolean } | null>(null)
  useEffect(() => {
    invoke(Events["browser.status"]).then(setStatus).catch(() => setStatus(null))
  }, [s.browserPath])
  const note = !status ? "" : status.path ? t("settings.toolFound", { path: status.path }) : status.configured ? t("settings.browserPathBad") : t("settings.browserPathMissing")
  return (
    <Row
      label={t("settings.browserPath")}
      info={t("settings.browserPathDesc")}
      desc={note && <span className={cn("block font-mono text-[11px] break-all", !status?.path && "text-warning")}>{note}</span>}
    >
      <BlurInput
        className="w-64 font-mono text-xs"
        placeholder={isWindows ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "/Applications/Google Chrome.app/…"}
        spellcheck={false}
        value={s.browserPath}
        onCommit={(v) => save({ browserPath: v.trim() })}
      />
    </Row>
  )
}

function ComputerDriverRow({ s }: { s: AppSettings }) {
  const [status, setStatus] = useState<ComputerStatus | null>(null)
  useEffect(() => {
    invoke(Events["computer.status"]).then(setStatus).catch(() => setStatus(null))
  }, [s.computerDriverPath])
  const note = !status
    ? ""
    : status.path
      ? status.version
        ? t("settings.ffmpegFound", { path: status.path, version: status.version })
        : t("settings.toolFound", { path: status.path })
      : status.configured
        ? t("settings.computerDriverBad")
        : t("settings.computerDriverMissing")
  return (
    <Row
      label={t("settings.computerDriverPath")}
      info={t("settings.computerDriverPathDesc")}
      desc={note && <span className={cn("block font-mono text-[11px] break-all", !status?.path && "text-warning")}>{note}</span>}
    >
      <BlurInput
        className="w-64 font-mono text-xs"
        placeholder={isWindows ? "C:\\Users\\…\\.local\\bin\\cua-driver.exe" : "/Applications/CuaDriver.app/Contents/MacOS/cua-driver"}
        spellcheck={false}
        value={s.computerDriverPath}
        onCommit={(v) => save({ computerDriverPath: v.trim() })}
      />
    </Row>
  )
}
