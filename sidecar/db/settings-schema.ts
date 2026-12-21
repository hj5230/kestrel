// AppSettings defaults, schema validation, legacy key migrations, and superset extra-key extraction.
import type { AppSettings } from "../../shared/protocol";
import { HOME } from "../env";
import { DEFAULT_BASH_WHITELIST } from "../permissions";
import { readLegacySecretsFromDb } from "./config-sections";

export const DEFAULT_SETTINGS: AppSettings = {
  language: "en",
  theme: "system",
  font: "google",
  codeFont: "google",
  uiScale: 1,
  transcriptWidth: "wide",
  shortcuts: {},
  defaultCwd: HOME,
  defaultProviderId: "",
  defaultModelId: "",
  defaultThinking: "medium",
  defaultPermissionMode: "auto",
  titleModel: "",
  suggestionsBeta: true,
  suggestionModel: "",
  compactModel: "",
  historySources: ["claude-code", "codex", "cursor"],
  autoCompact: true,
  compactThreshold: 0.8,
  keepRecentTokens: 24000,
  systemPromptAppend: "",
  instructionFiles: ["~/.kestrel/AGENTS.md", "~/.claude/CLAUDE.md"],
  loadProjectInstructions: true,
  skillDirs: ["~/.kestrel/skills", "~/.claude/skills", "~/.agents/skills"],
  disabledSkills: [],
  commandDirs: ["~/.kestrel/commands", "~/.claude/commands"],
  memoryEnabled: true,
  memoryAutoSave: true,
  memoryEmbedding: { api: "ollama", url: "", model: "", apiKey: "" },
  memoryReranker: { url: "", model: "", apiKey: "" },
  memoryMinScore: 0.25,
  memorySessionMinScore: 0.3,
  memoryJournalBeta: false,
  memoryRoutineModel: "",
  memoryDayStartHour: 4,
  memoryJournalIntervalHours: 4,
  memoryGovernanceHour: 4,
  proxyMode: "env",
  proxyUrl: "",
  tavilyApiKey: "",
  bashTimeoutSec: 120,
  bashConcurrency: 6,
  ffmpegPath: "",
  bashWhitelist: DEFAULT_BASH_WHITELIST,
  toolWhitelist: [],
  autoModel: "",
  autoEnvironment: "",
  autoBlockRules: "",
  autoAllowRules: "",
  notifyOnFinish: true,
  soundEnabled: true,
  hapticsEnabled: true,
  sendKey: "enter",
  transcriptView: "compact",
  richWebMedia: true,
  visualBeta: false,
  subagentsBeta: false,
  browserBeta: false,
  browserMode: "managed",
  browserHeadless: true,
  browserPath: "",
  computerBeta: false,
  computerDriverPath: "",
  remoteEnabled: false,
  remotePort: 47830,
  updateAutoCheck: true,
  updateChannel: "beta",
  logLevel: "normal",
};

/** Settings with a closed set of values. Anything else in the file falls back to the default. */
const CHOICES: Partial<Record<keyof AppSettings, readonly string[]>> = {
  language: ["en", "zh-CN"],
  theme: ["system", "light", "dark"],
  font: ["google", "system", "serif"],
  codeFont: ["google", "system"],
  transcriptWidth: ["narrow", "wide", "full"],
  defaultPermissionMode: ["manual", "acceptEdits", "auto", "bypass"],
  transcriptView: ["answer", "compact", "detailed", "verbose"],
  sendKey: ["enter", "mod-enter"],
  proxyMode: ["env", "none", "custom"],
  browserMode: ["managed", "attach"],
  updateChannel: ["beta", "stable"],
  logLevel: ["normal", "verbose"],
};

/** Numbers with a range. */
const RANGES: Partial<Record<keyof AppSettings, [number, number]>> = {
  uiScale: [0.75, 1.5],
  compactThreshold: [0.5, 0.95],
  bashTimeoutSec: [5, 600],
  bashConcurrency: [1, 16],
  memoryMinScore: [0, 1],
  memorySessionMinScore: [0, 1],
  memoryDayStartHour: [0, 12],
  memoryJournalIntervalHours: [1, 24],
  memoryGovernanceHour: [0, 23],
  remotePort: [1024, 65535],
};

export const PERMISSION_MODES = new Set(CHOICES.defaultPermissionMode);

const RESERVED_KEYS = new Set<string>([...Object.keys(DEFAULT_SETTINGS), "providers", "mcpServers", "webMediaBeta"]);

const sameType = (value: unknown, fallback: unknown) =>
  Array.isArray(fallback)
    ? Array.isArray(value)
    : fallback && typeof fallback === "object"
      ? !!value && typeof value === "object" && !Array.isArray(value)
      : typeof value === typeof fallback;

/** The defaults overlaid with `raw`, keeping only known keys of the right type and value. */
export function normalizeSettings(raw: Record<string, unknown>): { settings: AppSettings; rejected: string[] } {
  if (raw.defaultPermissionMode === "whitelist") raw = { ...raw, defaultPermissionMode: "auto" };
  if (!("richWebMedia" in raw) && typeof raw.webMediaBeta === "boolean") raw = { ...raw, richWebMedia: raw.webMediaBeta };
  // Upgrade untouched legacy 0.1 placeholder (never exposed in Settings UI) to calibrated 0.25 default once.
  if (!("memorySessionMinScore" in raw) && raw.memoryMinScore === 0.1) raw = { ...raw, memoryMinScore: 0.25 };
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  const rejected: string[] = [];
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS) as [keyof AppSettings, unknown][]) {
    if (!(key in raw)) continue;
    const value = raw[key];
    const range = RANGES[key];
    const ok =
      sameType(value, fallback) &&
      (!CHOICES[key] || CHOICES[key]!.includes(value as string)) &&
      (!range || (Number.isFinite(value) && (value as number) >= range[0] && (value as number) <= range[1]));
    if (!ok) {
      rejected.push(key);
      continue;
    }
    out[key] = fallback && typeof fallback === "object" && !Array.isArray(fallback) ? { ...fallback, ...(value as object) } : value;
  }
  return { settings: out as unknown as AppSettings, rejected };
}

/** Unknown top-level keys kept verbatim so settings.json can act as a superset of UI settings. */
export function extraKeys(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (!RESERVED_KEYS.has(k)) out[k] = v;
  return out;
}

/** One-time hydration of API keys from legacy SQLite meta.settings_secrets when absent from settings.json. */
export function applyLegacySecrets(raw: Record<string, unknown>): Record<string, unknown> {
  const legacy = readLegacySecretsFromDb();
  const next = { ...raw };
  if (!("tavilyApiKey" in next) && legacy.tavilyApiKey) next.tavilyApiKey = legacy.tavilyApiKey;
  if (legacy.memoryEmbeddingApiKey) {
    const cur =
      next.memoryEmbedding && typeof next.memoryEmbedding === "object" && !Array.isArray(next.memoryEmbedding)
        ? (next.memoryEmbedding as Record<string, unknown>)
        : {};
    if (!("apiKey" in cur)) next.memoryEmbedding = { ...DEFAULT_SETTINGS.memoryEmbedding, ...cur, apiKey: legacy.memoryEmbeddingApiKey };
  }
  if (legacy.memoryRerankerApiKey) {
    const cur =
      next.memoryReranker && typeof next.memoryReranker === "object" && !Array.isArray(next.memoryReranker)
        ? (next.memoryReranker as Record<string, unknown>)
        : {};
    if (!("apiKey" in cur)) next.memoryReranker = { ...DEFAULT_SETTINGS.memoryReranker, ...cur, apiKey: legacy.memoryRerankerApiKey };
  }
  return next;
}
