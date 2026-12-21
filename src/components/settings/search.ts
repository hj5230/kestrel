// What the settings search can find: every setting by the label and help text it shows, in both languages,
// so a query in English finds a setting while the UI is in Chinese and the other way round. Settings that
// live inside a list or dialog (one provider, one MCP server) are reached through their tab's own entry.
import { zhCN } from "@/lib/locales/zh-CN"
import { en, type MessageKey } from "@/lib/locales/en"
import { t } from "@/lib/i18n"

interface Entry {
  tab: string
  label: MessageKey
  desc?: MessageKey
  /** Extra words people search with that the label doesn't contain. */
  also?: string
}

const ENTRIES: Entry[] = [
  { tab: "general", label: "settings.language" },
  { tab: "general", label: "settings.theme", also: "dark light appearance 外观 深色 浅色" },
  { tab: "general", label: "settings.font", also: "typeface serif google sans 字体 衬线" },
  { tab: "general", label: "settings.codeFont", also: "monospace mono 等宽" },
  { tab: "general", label: "settings.uiScale", also: "zoom scale size 缩放 大小" },
  { tab: "general", label: "settings.transcriptWidth.label", also: "narrow wide full 宽度" },
  { tab: "general", label: "settings.cwd", also: "folder directory 目录 文件夹" },
  { tab: "general", label: "settings.model", desc: "settings.defaultsDesc" },
  { tab: "general", label: "settings.thinking", desc: "settings.thinkingDesc", also: "effort reasoning 推理" },
  { tab: "general", label: "settings.permission" },
  { tab: "general", label: "settings.sendKey", also: "enter shortcut 快捷键" },
  { tab: "general", label: "settings.transcriptView", desc: "settings.transcriptViewDesc" },
  { tab: "general", label: "settings.richWebMedia", desc: "settings.richWebMediaDesc", also: "image sources gallery 图文 图片 来源" },
  { tab: "general", label: "settings.suggestionsBeta", desc: "settings.suggestionsBetaDesc", also: "beta predict cue autocomplete suggestion tab 预测 推荐 补全" },
  { tab: "general", label: "settings.visualBeta", desc: "settings.visualBetaDesc", also: "beta visual chart diagram echarts mermaid html 可视化 图表" },
  { tab: "general", label: "settings.subagentsBeta", desc: "settings.subagentsBetaDesc", also: "beta subagent task delegate 子代理" },
  { tab: "general", label: "settings.browserBeta", desc: "settings.browserBetaDesc", also: "beta browser chrome cdp web automation 浏览器 网页" },
  { tab: "general", label: "settings.computerBeta", desc: "settings.computerBetaDesc", also: "beta computer use cua desktop gui macos 电脑 控制 桌面" },
  { tab: "general", label: "settings.memoryJournalBeta", desc: "settings.memoryJournalBetaDesc", also: "beta memory journal routine governance 日记 周记 月记 治理" },
  { tab: "general", label: "settings.notify", desc: "settings.notifyDesc" },
  { tab: "general", label: "settings.sounds", desc: "settings.soundsDesc", also: "audio chime 提示音 音效" },
  { tab: "general", label: "settings.haptics", desc: "settings.hapticsDesc", also: "vibration taptic 震动 振动" },
  { tab: "plugins", label: "settings.shell", desc: "settings.shellDesc", also: "zsh bash" },
  { tab: "plugins", label: "settings.ripgrep", desc: "settings.ripgrepDesc", also: "rg grep" },
  { tab: "general", label: "settings.bashTimeout", desc: "settings.bashTimeoutDesc" },
  { tab: "general", label: "settings.bashConcurrency", desc: "settings.bashConcurrencyDesc", also: "parallel concurrency bash 并行 并发" },
  { tab: "plugins", label: "settings.proxy", desc: "settings.proxyDesc", also: "http https" },
  { tab: "plugins", label: "settings.tavilyKey", desc: "settings.tavilyKeyDesc", also: "web search 搜索" },
  { tab: "plugins", label: "settings.ffmpeg", desc: "settings.ffmpegDesc", also: "image heic video 图片 视频" },
  { tab: "plugins", label: "settings.browserPath", desc: "settings.browserPathDesc", also: "chrome chromium edge brave arc browser cdp 浏览器" },
  { tab: "plugins", label: "settings.computerDriverPath", desc: "settings.computerDriverPathDesc", also: "cua cua-driver computer use desktop macos 桌面 电脑" },
  { tab: "general", label: "settings.titleModel", desc: "settings.titleModelDesc" },
  { tab: "general", label: "settings.suggestionModel", desc: "settings.suggestionModelDesc", also: "predict cue autocomplete suggestion tab 预测 推荐 补全" },
  { tab: "general", label: "settings.autoCompact", desc: "settings.contextDesc" },
  { tab: "general", label: "settings.threshold" },
  { tab: "general", label: "settings.compactModel", desc: "settings.compactModelDesc" },
  { tab: "general", label: "settings.keepRecent", desc: "settings.keepRecentDesc" },
  { tab: "providers", label: "models.title", desc: "models.desc", also: "provider api key openrouter openai anthropic 服务商" },
  { tab: "capabilities", label: "mcp.title", desc: "mcp.desc" },
  { tab: "capabilities", label: "settings.skillDirs", desc: "settings.skillDirsDesc" },
  { tab: "personalization", label: "settings.commandDirs", desc: "settings.commandDirsDesc", also: "slash 斜杠" },
  { tab: "capabilities", label: "settings.skillsFound", desc: "settings.skillsDesc" },
  { tab: "personalization", label: "settings.globalInstructions", desc: "settings.globalInstructionsDesc", also: "system prompt 系统提示词" },
  { tab: "personalization", label: "settings.instructionFiles", desc: "settings.instructionFilesDesc", also: "agents.md claude.md" },
  { tab: "personalization", label: "settings.loadProject", desc: "settings.loadProjectDesc" },
  { tab: "memory", label: "memory.enable", desc: "memory.enableDesc" },
  { tab: "memory", label: "memory.autoSave", desc: "memory.autoSaveDesc" },
  { tab: "memory", label: "memory.minScore", desc: "memory.minScoreDesc", also: "threshold recall rerank score 阈值 召回 分数" },
  { tab: "memory", label: "memory.sessionMinScore", desc: "memory.sessionMinScoreDesc", also: "threshold session recall history 阈值 会话 召回" },
  { tab: "plugins", label: "memory.models", desc: "memory.modelsDesc", also: "embedding reranker" },
  { tab: "memory", label: "memory.notes" },
  { tab: "memory", label: "history.title", desc: "history.desc", also: "claude code codex cursor" },
  { tab: "permissions", label: "settings.defaultMode", desc: "settings.alwaysAllowed" },
  { tab: "permissions", label: "settings.autoReview", desc: "settings.autoReviewDesc" },
  { tab: "permissions", label: "settings.autoModel", desc: "settings.autoModelDesc" },
  { tab: "permissions", label: "settings.bashWhitelist", desc: "settings.bashWhitelistDesc", also: "allowlist command 命令" },
  { tab: "permissions", label: "settings.toolWhitelist", desc: "settings.toolWhitelistDesc" },
  { tab: "connectivity", label: "mobile.enable", desc: "mobile.enableDesc", also: "phone iphone 手机" },
  { tab: "connectivity", label: "mobile.stayAwake", desc: "mobile.stayAwakeDesc", also: "sleep lid 睡眠" },
  { tab: "connectivity", label: "mobile.port" },
  { tab: "connectivity", label: "mobile.pairTitle", desc: "mobile.pairDesc", also: "qr 二维码" },
  { tab: "connectivity", label: "mobile.devices" },
  { tab: "connectivity", label: "tailscale.title", desc: "tailscale.desc", also: "vpn remote 远程" },
  { tab: "connectivity", label: "connection.title" },
  { tab: "shortcuts", label: "shortcuts.title", desc: "shortcuts.desc", also: "keyboard hotkey keybinding 快捷键 按键" },
  { tab: "about", label: "settings.settingsFile", desc: "settings.settingsFileDesc", also: "json config 配置" },
  { tab: "about", label: "log.title", desc: "log.desc", also: "log debug verbose 日志 排查" },
  { tab: "about", label: "settings.aboutTitle", desc: "settings.aboutDesc", also: "version data 版本 数据" },
]

const both = (k?: MessageKey) => (k ? `${en[k]} ${zhCN[k]}` : "")

export interface SearchHit {
  tab: string
  label: string
  desc?: string
}

export function searchSettings(query: string, tabs: string[]): SearchHit[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return ENTRIES.filter((e) => tabs.includes(e.tab))
    .filter((e) => {
      const hay = `${both(e.label)} ${both(e.desc)} ${e.also ?? ""} ${both(`settings.tab.${e.tab}` as MessageKey)}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    .map((e) => ({ tab: e.tab, label: t(e.label), desc: e.desc ? t(e.desc) : undefined }))
}
