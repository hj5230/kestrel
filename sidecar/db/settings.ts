// App settings and the configured MCP servers. Settings are a typed table of defaults; the settings file
// (settings-file.ts) stores only what differs from them, so it stays short enough to read and edit by hand.
// API keys are the exception: they stay in the database (settings-secrets.ts) and never reach the file.
import type { AppSettings, McpServerConfig } from "../../shared/protocol";
import { HOME } from "../env";
import { logger } from "../log";
import { validateMemoryEndpoint } from "../memory-config";
import { BASH_WHITELIST_ADDED_V2, DEFAULT_BASH_WHITELIST } from "../permissions";
import { db, json } from "./connection";
import { openSettingsFile, readSettingsFile, writeSettingsFile } from "./settings-file";
import { loadSecrets, saveSecrets, secretsOf, withSecrets, withoutSecrets, type Secrets } from "./settings-secrets";

const log = logger("settings");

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
  memoryMinScore: 0.1,
  memoryJournalBeta: false,
  memoryRoutineModel: "",
  memoryDayStartHour: 4,
  memoryJournalIntervalHours: 4,
  memoryGovernanceHour: 4,
  proxyMode: "env",
  proxyUrl: "",
  tavilyApiKey: "",
  bashTimeoutSec: 120,
  ffmpegPath: "",
  bashWhitelist: DEFAULT_BASH_WHITELIST,
  toolWhitelist: [],
  autoModel: "",
  autoEnvironment: "",
  autoBlockRules: "",
  autoAllowRules: "",
  notifyOnFinish: true,
  sendKey: "enter",
  transcriptView: "compact",
  webMediaBeta: false,
  visualBeta: false,
  subagentsBeta: false,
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
  updateChannel: ["beta", "stable"],
  logLevel: ["normal", "verbose"],
};
/** Numbers with a range. */
const RANGES: Partial<Record<keyof AppSettings, [number, number]>> = {
  uiScale: [0.75, 1.5],
  compactThreshold: [0.5, 0.95],
  bashTimeoutSec: [5, 600],
  memoryMinScore: [0, 1],
  memoryDayStartHour: [0, 12],
  memoryJournalIntervalHours: [1, 24],
  memoryGovernanceHour: [0, 23],
  remotePort: [1024, 65535],
};

export const PERMISSION_MODES = new Set(CHOICES.defaultPermissionMode);

const sameType = (value: unknown, fallback: unknown) =>
  Array.isArray(fallback) ? Array.isArray(value) : fallback && typeof fallback === "object" ? !!value && typeof value === "object" && !Array.isArray(value) : typeof value === typeof fallback;

/** The defaults overlaid with `raw`, keeping only known keys of the right type and value. */
function normalize(raw: Record<string, unknown>): { settings: AppSettings; rejected: string[] } {
  // "whitelist" was renamed to "auto" (the allowlist now feeds a smarter mode).
  if (raw.defaultPermissionMode === "whitelist") raw = { ...raw, defaultPermissionMode: "auto" };
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  const rejected: string[] = [];
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS) as [keyof AppSettings, unknown][]) {
    if (!(key in raw)) continue;
    const value = raw[key];
    const range = RANGES[key];
    const ok = sameType(value, fallback) && (!CHOICES[key] || CHOICES[key]!.includes(value as string)) &&
      (!range || (Number.isFinite(value) && (value as number) >= range[0] && (value as number) <= range[1]));
    if (!ok) { rejected.push(key); continue; }
    out[key] = fallback && typeof fallback === "object" && !Array.isArray(fallback) ? { ...fallback, ...(value as object) } : value;
  }
  return { settings: out as unknown as AppSettings, rejected };
}

const NO_SECRETS: Secrets = { tavilyApiKey: "", memoryEmbeddingApiKey: "", memoryRerankerApiKey: "" };

/** What the file holds: every value that differs from its default, in the defaults' order, without API keys. */
function fileValues(s: AppSettings): Record<string, unknown> {
  const plain = withSecrets(s, NO_SECRETS) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (JSON.stringify(plain[key]) !== JSON.stringify(fallback)) out[key] = plain[key];
  }
  return withoutSecrets(out).values;
}

let current: AppSettings = { ...DEFAULT_SETTINGS };
let saved: Record<string, unknown> = {};
let secrets: Secrets = { ...NO_SECRETS };
const listeners = new Set<(prev: AppSettings, next: AppSettings) => void>();

/** Called when the file changes outside the app, after the new values are in effect. */
export function onSettingsChanged(fn: (prev: AppSettings, next: AppSettings) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function adopt(raw: Record<string, unknown>, source: string) {
  const { values, found } = withoutSecrets(raw);
  if (found.length && source === "file") log.warn("API keys in the settings file are ignored; set them in the app", { keys: found });
  const { settings, rejected } = normalize(values);
  if (rejected.length) log.warn("settings ignored", { keys: rejected, source });
  saved = values;
  current = withSecrets(settings, secrets);
}

function reload() {
  const raw = readSettingsFile();
  if (raw instanceof Error || raw === null) {
    log.warn("settings file could not be read; keeping the current settings", { error: raw ?? "missing" });
    return;
  }
  const prev = current;
  adopt(raw, "file");
  log.info("settings file changed", { keys: Object.keys(raw) });
  for (const fn of listeners) {
    try { fn(prev, current); } catch (e) { log.warn("a settings listener threw", { error: e }); }
  }
}

/** Opens the file for this data folder. The first time, the settings kept in the database move into it. */
export function loadSettings(dataDir: string, dev: boolean) {
  openSettingsFile(dataDir, dev, reload);
  secrets = loadSecrets();
  const raw = readSettingsFile();
  if (raw instanceof Error) {
    log.warn("settings file is not valid JSON; using defaults until it is fixed", { error: raw });
    adopt({}, "defaults");
    return;
  }
  if (raw) return adopt(raw, "file");
  // First start with the file: the old settings row is copied in, its keys into the secrets row. The old row stays
  // where it was, so going back to an earlier version keeps working.
  const row = db.query("SELECT value FROM meta WHERE key = 'settings'").get() as { value: string } | null;
  const old = json<Record<string, unknown>>(row?.value, {});
  const keys = secretsOf(old as Partial<AppSettings>);
  if (Object.values(keys).some(Boolean)) {
    secrets = { ...secrets, ...Object.fromEntries(Object.entries(keys).filter(([, v]) => v)) };
    saveSecrets(secrets);
  }
  adopt(withoutSecrets(old).values, row ? "database" : "defaults");
  writeSettingsFile(fileValues(current));
  log.info("settings file created", { migrated: !!row });
}

/** A saved allowlist is the user's own and stays as it is, except that entries added to the defaults later are
 *  merged in once. Entries the user removed from an earlier default list stay removed. */
export function mergeBashDefaults() {
  const done = db.query("SELECT value FROM meta WHERE key = 'bash_defaults_rev'").get() as { value: string } | null;
  if (Number(done?.value ?? 1) >= 2) return;
  const list = saved.bashWhitelist;
  if (Array.isArray(list)) {
    const have = new Set(list);
    saveSettings({ bashWhitelist: [...list, ...BASH_WHITELIST_ADDED_V2.filter((e) => !have.has(e))] });
  }
  db.run("INSERT INTO meta (key, value) VALUES ('bash_defaults_rev', '2') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
}

export function getSettings(): AppSettings {
  return { ...current };
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const known = Object.fromEntries(Object.entries(patch).filter(([k]) => k in DEFAULT_SETTINGS));
  const unknown = Object.keys(patch).filter((k) => !(k in known));
  if (unknown.length) log.warn("unknown settings ignored", { keys: unknown });
  if (known.memoryEmbedding !== undefined) known.memoryEmbedding = validateMemoryEndpoint(known.memoryEmbedding, true);
  if (known.memoryReranker !== undefined) known.memoryReranker = validateMemoryEndpoint(known.memoryReranker);
  const { settings, rejected } = normalize({ ...current, ...known });
  if (rejected.length) throw new Error(`Invalid setting: ${rejected.join(", ")}`);
  const nextSecrets = { ...secrets, ...secretsOf(settings) };
  if (JSON.stringify(nextSecrets) !== JSON.stringify(secrets)) saveSecrets(nextSecrets);
  secrets = nextSecrets;
  const values = fileValues(settings);
  writeSettingsFile(values);
  saved = values;
  current = withSecrets(settings, secrets);
  return getSettings();
}

export const rowToMcp = (r: any): McpServerConfig => ({
  id: r.id,
  name: r.name,
  transport: r.transport,
  command: r.command,
  args: json(r.args, []),
  env: json(r.env, {}),
  url: r.url,
  headers: json(r.headers, {}),
  enabled: !!r.enabled,
});

export function listMcpServers(): McpServerConfig[] {
  return db.query("SELECT * FROM mcp_servers ORDER BY created_at").all().map(rowToMcp);
}

export function upsertMcpServer(s: McpServerConfig) {
  db.run(
    `INSERT INTO mcp_servers (id, name, transport, command, args, env, url, headers, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, transport = excluded.transport, command = excluded.command,
       args = excluded.args, env = excluded.env, url = excluded.url, headers = excluded.headers, enabled = excluded.enabled`,
    [s.id, s.name, s.transport, s.command, JSON.stringify(s.args), JSON.stringify(s.env), s.url, JSON.stringify(s.headers), s.enabled ? 1 : 0, Date.now()],
  );
}

export function deleteMcpServer(id: string) {
  db.run("DELETE FROM mcp_servers WHERE id = ?", [id]);
}
