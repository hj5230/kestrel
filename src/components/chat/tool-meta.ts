// How a tool call is named and summarized in one line: its icon, label and the argument worth showing.
import type { ComponentType } from "preact"
import { AppWindowIcon, BotIcon, BrainIcon, CalendarClockIcon, CameraIcon, ChartColumnIcon, CircleHelpIcon, CodeIcon, FileTextIcon, FilePenLineIcon, FilePlusIcon, FolderOpenIcon, FolderSearchIcon, GlobeIcon, HistoryIcon, LayersIcon, ListChecksIcon, MessagesSquareIcon, MonitorIcon, MousePointerClickIcon, PlugIcon, ScanTextIcon, ScrollTextIcon, SearchIcon, SparklesIcon, SquareIcon, TerminalIcon, WrenchIcon } from "lucide-react"
import type { Todo, ToolCallBlock, ToolResultMsg } from "@shared/protocol"
import { shortPath } from "@/lib/format"
import { appInfo } from "@/lib/application/state"
import { t, type MessageKey } from "@/lib/i18n"

export type ToolState = "running" | "pending" | "done" | "error" | "denied" | "interrupted"

export const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  read: FileTextIcon,
  write: FilePlusIcon,
  edit: FilePenLineIcon,
  ls: FolderOpenIcon,
  glob: FolderSearchIcon,
  grep: SearchIcon,
  bash: TerminalIcon,
  bash_output: ScrollTextIcon,
  kill_shell: SquareIcon,
  web_fetch: GlobeIcon,
  web_search: GlobeIcon,
  browser_open: GlobeIcon,
  browser_snapshot: ScanTextIcon,
  browser_act: MousePointerClickIcon,
  browser_screenshot: CameraIcon,
  browser_tabs: LayersIcon,
  browser_eval: CodeIcon,
  computer_desktop: MonitorIcon,
  computer_window: AppWindowIcon,
  computer_act: MousePointerClickIcon,
  todo_write: ListChecksIcon,
  task: BotIcon,
  ask_user: CircleHelpIcon,
  render_visual: ChartColumnIcon,
  search_sessions: HistoryIcon,
  read_session: MessagesSquareIcon,
  skill: SparklesIcon,
  memory_recall: BrainIcon,
  memory_search: BrainIcon,
  memory_read: BrainIcon,
  memory_write: BrainIcon,
  memory_delete: BrainIcon,
  schedule: CalendarClockIcon,
}

export const p = (v: unknown) => shortPath(String(v ?? ""), appInfo.value?.home)

export function toolIcon(name: string): ComponentType<{ className?: string }> {
  if (name.startsWith("mcp__")) return PlugIcon
  return ICONS[name] ?? WrenchIcon
}

export function toolLabel(name: string): string {
  if (name.startsWith("mcp__")) {
    const { server, tool } = mcpLabel(name)
    return `${server} · ${tool}`
  }
  return ICONS[name] ? t(`tool.${name}` as MessageKey) : name
}

export function summary(call: ToolCallBlock): string {
  const a = call.arguments ?? {}
  switch (call.name) {
    case "read":
      return p(a.path) + (a.offset ? `:${a.offset}${a.limit ? `-${a.offset + a.limit - 1}` : ""}` : "")
    case "write":
    case "edit":
      return p(a.path)
    case "ls":
      return p(a.path ?? ".")
    case "glob":
      return `${a.pattern ?? ""}${a.path ? `  in ${p(a.path)}` : ""}`
    case "grep":
      return `${a.pattern ?? ""}${a.glob ? `  (${a.glob})` : ""}${a.path ? `  in ${p(a.path)}` : ""}`
    case "bash":
      return a.command ?? ""
    case "bash_output":
    case "kill_shell":
      return a.shell_id ?? ""
    case "web_fetch":
    case "browser_open":
      return a.url ?? ""
    case "browser_act":
      return [a.action, a.ref, a.key, a.text ? JSON.stringify(String(a.text).slice(0, 40)) : ""].filter(Boolean).join(" ")
    case "browser_tabs":
      return [a.action, a.tab_id].filter(Boolean).join(" ")
    case "browser_eval":
      return String(a.expression ?? "").replace(/\s+/g, " ").slice(0, 100)
    case "browser_snapshot":
    case "browser_screenshot":
      return a.tab_id ? String(a.tab_id) : ""
    case "computer_desktop":
      return [a.action, a.pid ? `pid:${a.pid}` : ""].filter(Boolean).join(" ")
    case "computer_window":
      return [a.pid ? `pid:${a.pid}` : "", a.window_id ? `win:${a.window_id}` : "", a.zoom ? "zoom" : ""].filter(Boolean).join(" ")
    case "computer_act":
      return [
        a.action,
        a.bundle_id ?? a.app_name,
        a.element_index !== undefined ? `#${a.element_index}` : "",
        a.key,
        Array.isArray(a.keys) ? a.keys.join("+") : "",
        Array.isArray(a.menu_path) ? a.menu_path.join(" → ") : "",
        a.text ? JSON.stringify(String(a.text).slice(0, 40)) : "",
      ]
        .filter(Boolean)
        .join(" ")
    case "web_search":
    case "search_sessions":
      return a.query ?? ""
    case "read_session":
      return a.session_id ?? ""
    case "task":
      return a.description ?? ""
    case "ask_user":
      return a.questions?.[0]?.question ?? a.title ?? ""
    case "render_visual":
      return String(a.title ?? "")
    case "skill":
      return a.name ?? ""
    case "memory_recall":
      return ""
    case "memory_write":
      return `${a.topic ?? ""}/${a.name ?? ""}${a.kind ? ` [${a.kind}]` : ""}`
    case "memory_read":
      return Array.isArray(a.ids) ? a.ids.join(", ") : a.id ?? ""
    case "memory_delete":
      return a.id ?? ""
    case "memory_search":
      return [a.query, a.kind && `[${a.kind}]`, a.topic && `in ${a.topic}`].filter(Boolean).join("  ")
    case "schedule":
      return [a.action, a.name || a.id].filter(Boolean).join(" ")
    case "todo_write":
      return `${(a.todos ?? []).filter((t: Todo) => t.status === "completed").length}/${(a.todos ?? []).length}`
    default:
      return JSON.stringify(a).slice(0, 160)
  }
}

export function resultText(r?: ToolResultMsg): string {
  return r?.content.map((c) => (c.type === "text" ? c.text : t("tool.imagePlaceholder"))).join("\n") ?? ""
}

export function mcpLabel(name: string) {
  const [, server, tool] = name.split("__")
  return { server, tool }
}
