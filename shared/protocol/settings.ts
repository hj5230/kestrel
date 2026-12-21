// App settings and the extensions they configure: MCP servers, skills, slash commands and memory.
import type { ThinkingLevel, PermissionMode, Language, TranscriptView } from "./models";
import type { LogVerbosity } from "./log";

export interface McpServerConfig {
  id: string;
  name: string;
  transport: "stdio" | "http" | "sse";
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  enabled: boolean;
}

export interface McpServerStatus {
  id: string;
  name: string;
  state: "disabled" | "connecting" | "connected" | "error";
  error: string | null;
  tools: { name: string; description: string }[];
}

export interface SkillInfo {
  name: string;
  description: string;
  path: string;
  source: string;
}

/** Official Memory v2 kinds; replaces legacy user/feedback/project/reference with explicit semantics. */
export type MemoryKind = "self" | "person" | "setting" | "period" | "event" | "project" | "rule" | "knowledge" | "journal";
export type MemoryType = MemoryKind;

export interface MemoryModelEndpoint {
  url: string;
  model: string;
  apiKey: string;
}

export interface MemoryEmbeddingEndpoint extends MemoryModelEndpoint {
  api: "ollama" | "openai";
}

export interface MemoryStatus {
  state: "disabled" | "unconfigured" | "indexing" | "ready" | "error";
  total: number;
  indexed: number;
  error: string | null;
  pending: number;
  failed: number;
  saveError: string | null;
  migrated: number;
}

export interface MemoryEvidence {
  sessionId: string;
  seq: number;
  quote: string;
}

export interface MemorySummary {
  /** Stable identity, preserved when a note is moved or renamed. */
  id: string;
  locator: string;
  revision: string;
  aliases: string[];
  topic: string;
  name: string;
  /** Human-readable display title in the user's language (never a raw filename slug). */
  title: string;
  kind: MemoryKind;
  /** Back-compat alias for `kind`. */
  type: MemoryKind;
  tags: string[];
  when?: string;
  /** One line shown in the agent's index; decides whether the agent opens the memory. */
  description: string;
  /** Session that created it, when it was saved during a chat. */
  source: string;
  createdAt: number;
  modifiedAt: number;
  impressions?: number;
  opens?: number;
}

export interface MemoryEntry extends MemorySummary {
  content: string;
  evidence: MemoryEvidence[];
}

export interface SlashCommandInfo {
  name: string;
  description: string;
  kind: "builtin" | "prompt" | "skill";
  source?: string;
}

export interface ComputerStatus {
  path: string | null;
  configured: boolean;
  version: string | null;
  daemonRunning: boolean;
  permissions: "granted" | "missing" | "unknown";
  accessibility: boolean | null;
  screenRecording: boolean | null;
  reason?: string;
}

export interface AppSettings {
  language: Language;
  theme: "system" | "light" | "dark";
  /** Text font: the bundled Google Sans Flex, the system font, or the system serif. */
  font: "google" | "system" | "serif";
  /** Code font: the bundled Google Sans Code or the system monospace. */
  codeFont: "google" | "system";
  /** Interface scale, applied as the window's zoom (1 = 100%). */
  uiScale: number;
  /** How wide the conversation column is: narrow, wide, or the whole window. */
  transcriptWidth: "narrow" | "wide" | "full";
  /** Keyboard shortcuts the user changed, by action id; actions not listed use their default. */
  shortcuts: Record<string, string>;
  defaultCwd: string;
  defaultProviderId: string;
  defaultModelId: string;
  defaultThinking: ThinkingLevel;
  defaultPermissionMode: PermissionMode;
  /** `providerId::modelId` that names new sessions; empty = the session's own model. */
  titleModel: string;
  /** Beta: predict 3 likely next user prompts after each assistant turn (enabled by default). */
  suggestionsBeta: boolean;
  /** `providerId::modelId` that predicts next user prompts (`""` = session model). */
  suggestionModel: string;
  /** `providerId::modelId` that summarizes old turns when the context fills up; empty = the session's own model. */
  compactModel: string;
  /** Other apps whose conversations the agent may search: "claude-code", "codex", "cursor". */
  historySources: string[];
  autoCompact: boolean;
  compactThreshold: number;
  keepRecentTokens: number;
  systemPromptAppend: string;
  instructionFiles: string[];
  loadProjectInstructions: boolean;
  skillDirs: string[];
  disabledSkills: string[];
  commandDirs: string[];
  /** Agent keeps notes across sessions (~/.kestrel/memory): reads them at start and can add, change and delete. */
  memoryEnabled: boolean;
  /** Agent may save on its own judgement; off means only when the user asks it to remember something. */
  memoryAutoSave: boolean;
  memoryEmbedding: MemoryEmbeddingEndpoint;
  memoryReranker: MemoryModelEndpoint;
  /** Minimum reranker/relevance score (0–1) required for memory_recall to surface context notes. */
  memoryMinScore: number;
  /** Minimum reranker/relevance score (0–1) required for memory_recall to surface related past sessions. */
  memorySessionMinScore: number;
  /** Beta: background journal (day/week/month) and governance routines for memory. */
  memoryJournalBeta: boolean;
  /** `providerId::modelId` used by memory journal & governance routines; empty = default model. */
  memoryRoutineModel: string;
  /** Local hour (0–12) at which a logical day begins for journals (default 4 = 4:00 AM). */
  memoryDayStartHour: number;
  /** Hours between cascading journal routine runs (default 4). */
  memoryJournalIntervalHours: number;
  /** Local hour (0–23) for nightly memory governance routine (default 4). */
  memoryGovernanceHour: number;
  proxyMode: "env" | "none" | "custom";
  proxyUrl: string;
  /** Tavily API key. The web_search tool exists only while this is set. */
  tavilyApiKey: string;
  bashTimeoutSec: number;
  /** Maximum number of foreground bash commands allowed to run in parallel (1 = sequential). */
  bashConcurrency: number;
  /** ffmpeg used to convert pictures the webview can't decode; empty = found on PATH or in Homebrew's folders. */
  ffmpegPath: string;
  bashWhitelist: string[];
  toolWhitelist: string[];
  /** `providerId::modelId` of the model that reviews calls in auto mode; empty = no reviewer, unclear calls are asked. */
  autoModel: string;
  /** Auto-review policy, appended to the built-in one: what counts as trusted (repos, hosts, buckets). */
  autoEnvironment: string;
  /** Extra things the reviewer must block. */
  autoBlockRules: string;
  /** Exceptions: things the reviewer must allow even though a block rule matches. */
  autoAllowRules: string;
  notifyOnFinish: boolean;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  sendKey: "enter" | "mod-enter";
  transcriptView: TranscriptView;
  /** Include web images in search/fetch results, allow inline verified images, and show turn Sources. */
  richWebMedia: boolean;
  /** Beta: allow the agent to call render_visual for inline charts, diagrams, and interactive HTML widgets. */
  visualBeta: boolean;
  /** Beta: allow the agent to delegate tasks to child subagent sessions via the task tool. */
  subagentsBeta: boolean;
  /** Beta: allow the agent to drive an installed Chromium browser over CDP (no bundled Chromium). */
  browserBeta: boolean;
  /** managed: launch installed Chrome with an isolated Kestrel profile; attach: connect to running Chrome via DevToolsActivePort. */
  browserMode: "managed" | "attach";
  /** Run the managed browser headless (true) or as a visible window (false). */
  browserHeadless: boolean;
  /** Optional custom Chromium-based browser executable path; empty = auto-detect Chrome/Brave/Edge/Arc. */
  browserPath: string;
  /** Beta: allow the agent to inspect and control native desktop apps via Cua Driver (cua-driver). */
  computerBeta: boolean;
  /** Optional custom cua-driver executable path; empty = auto-detect ~/.local/bin, CuaDriver.app, or PATH. */
  computerDriverPath: string;
  remoteEnabled: boolean;
  remotePort: number;
  /** Look for a new version at launch and every few hours, and download it in the background. */
  updateAutoCheck: boolean;
  /** beta: every published build; stable: only releases without a pre-release tag. */
  updateChannel: "beta" | "stable";
  /** normal: info and above; verbose: also debug. Warnings and errors are always logged and kept longer. */
  logLevel: LogVerbosity;
}
