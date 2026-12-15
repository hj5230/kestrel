// Unified configuration store backed by settings.json (owner-only 0600). The file is the single source of truth
// for every Kestrel setting, API key, model provider/model catalog, and MCP server, and preserves extra user keys.
import type { AppSettings, McpServerConfig, ModelConfig, ProviderConfig } from "../../shared/protocol";
import { logger } from "../log";
import { validateMemoryEndpoint } from "../memory-config";
import { BASH_WHITELIST_ADDED_V2 } from "../permissions";
import {
  normalizeMcpServers,
  normalizeProviders,
  readLegacyMcpFromDb,
  readLegacyProvidersFromDb,
  serializeProviders,
} from "./config-sections";
import { db, json } from "./connection";
import { openSettingsFile, readSettingsFile, writeSettingsFile } from "./settings-file";
import { applyLegacySecrets, DEFAULT_SETTINGS, extraKeys, normalizeSettings, PERMISSION_MODES } from "./settings-schema";

export { DEFAULT_SETTINGS, PERMISSION_MODES };

const log = logger("settings");

export interface ConfigChange {
  prev: AppSettings;
  next: AppSettings;
  providersChanged: boolean;
  mcpChanged: boolean;
}

let current: AppSettings = { ...DEFAULT_SETTINGS };
let providers: ProviderConfig[] = [];
let models: ModelConfig[] = [];
let mcpServers: McpServerConfig[] = [];
let extras: Record<string, unknown> = {};
const listeners = new Set<(change: ConfigChange) => void>();

/** Called when settings.json changes outside the app, after the new values are in effect. */
export function onConfigChanged(fn: (change: ConfigChange) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function onSettingsChanged(fn: (prev: AppSettings, next: AppSettings) => void) {
  return onConfigChanged(({ prev, next }) => fn(prev, next));
}

function fullConfig(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) out[key] = current[key];
  out.providers = serializeProviders(providers, models);
  out.mcpServers = mcpServers;
  for (const [k, v] of Object.entries(extras)) if (!(k in out)) out[k] = v;
  return out;
}

export function persistConfig() {
  writeSettingsFile(fullConfig());
}

function adopt(raw: Record<string, unknown>, source: string, opts: { preserveMissingSections?: boolean } = {}) {
  const { settings, rejected } = normalizeSettings(raw);
  if (rejected.length) log.warn("settings ignored", { keys: rejected, source });
  current = settings;
  extras = extraKeys(raw);
  if ("providers" in raw) {
    const parsed = normalizeProviders(raw.providers);
    if (parsed) {
      providers = parsed.providers;
      models = parsed.models;
    } else {
      log.warn("providers section ignored", { source });
    }
  } else if (!opts.preserveMissingSections) {
    providers = [];
    models = [];
  }
  if ("mcpServers" in raw) {
    const parsed = normalizeMcpServers(raw.mcpServers);
    if (parsed) mcpServers = parsed;
    else log.warn("mcpServers section ignored", { source });
  } else if (!opts.preserveMissingSections) {
    mcpServers = [];
  }
}

function reload() {
  const raw = readSettingsFile();
  if (raw instanceof Error || raw === null) {
    log.warn("settings file could not be read; keeping the current settings", { error: raw ?? "missing" });
    return;
  }
  const prev = current;
  const prevProviders = JSON.stringify(serializeProviders(providers, models));
  const prevMcp = JSON.stringify(mcpServers);
  adopt(raw, "file");
  const providersChanged = JSON.stringify(serializeProviders(providers, models)) !== prevProviders;
  const mcpChanged = JSON.stringify(mcpServers) !== prevMcp;
  log.info("settings file changed", { keys: Object.keys(raw), providersChanged, mcpChanged });
  const change: ConfigChange = { prev, next: current, providersChanged, mcpChanged };
  for (const fn of listeners) {
    try { fn(change); } catch (e) { log.warn("a settings listener threw", { error: e }); }
  }
}

/** Opens settings.json for this data folder, migrating any legacy SQLite settings, secrets, providers, or MCP servers once. */
export function loadSettings(dataDir: string, dev: boolean) {
  openSettingsFile(dataDir, dev, reload);
  const raw = readSettingsFile();
  if (raw instanceof Error) {
    log.warn("settings file is not valid JSON; using defaults until it is fixed", { error: raw });
    const legacy = readLegacyProvidersFromDb();
    current = { ...DEFAULT_SETTINGS };
    providers = legacy.providers;
    models = legacy.models;
    mcpServers = readLegacyMcpFromDb();
    extras = {};
    return;
  }
  if (raw) {
    adopt(applyLegacySecrets(raw), "file", { preserveMissingSections: true });
    if (!("providers" in raw)) {
      const legacy = readLegacyProvidersFromDb();
      providers = legacy.providers;
      models = legacy.models;
    }
    if (!("mcpServers" in raw)) mcpServers = readLegacyMcpFromDb();
    persistConfig();
    return;
  }
  const row = db.query("SELECT value FROM meta WHERE key = 'settings'").get() as { value: string } | null;
  const old = applyLegacySecrets(json<Record<string, unknown>>(row?.value, {}));
  adopt(old, row ? "database" : "defaults", { preserveMissingSections: true });
  const legacyProviders = readLegacyProvidersFromDb();
  providers = legacyProviders.providers;
  models = legacyProviders.models;
  mcpServers = readLegacyMcpFromDb();
  persistConfig();
  log.info("settings file created", { migrated: !!row || providers.length > 0 || mcpServers.length > 0 });
}

/** A saved allowlist is the user's own and stays as it is, except that entries added to the defaults later are
 *  merged in once. Entries the user removed from an earlier default list stay removed. */
export function mergeBashDefaults() {
  const done = db.query("SELECT value FROM meta WHERE key = 'bash_defaults_rev'").get() as { value: string } | null;
  if (Number(done?.value ?? 1) >= 2) return;
  const list = current.bashWhitelist;
  const have = new Set(list);
  const missing = BASH_WHITELIST_ADDED_V2.filter((e) => !have.has(e));
  if (missing.length) saveSettings({ bashWhitelist: [...list, ...missing] });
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
  const { settings, rejected } = normalizeSettings({ ...current, ...known });
  if (rejected.length) throw new Error(`Invalid setting: ${rejected.join(", ")}`);
  current = settings;
  persistConfig();
  return getSettings();
}

export function getConfigProviders(): ProviderConfig[] {
  return providers;
}

export function getConfigModels(): ModelConfig[] {
  return models;
}

export function setConfigProvidersAndModels(nextProviders: ProviderConfig[], nextModels: ModelConfig[]) {
  providers = nextProviders;
  models = nextModels;
  persistConfig();
}

export function listMcpServers(): McpServerConfig[] {
  return mcpServers.map((s) => ({ ...s, args: [...s.args], env: { ...s.env }, headers: { ...s.headers } }));
}

export function upsertMcpServer(s: McpServerConfig) {
  const next: McpServerConfig = {
    id: s.id,
    name: s.name,
    transport: s.transport,
    command: s.command,
    args: [...s.args],
    env: { ...s.env },
    url: s.url,
    headers: { ...s.headers },
    enabled: !!s.enabled,
  };
  const i = mcpServers.findIndex((m) => m.id === next.id);
  mcpServers = i >= 0 ? mcpServers.map((m, idx) => (idx === i ? next : m)) : [...mcpServers, next];
  persistConfig();
}

export function deleteMcpServer(id: string) {
  mcpServers = mcpServers.filter((m) => m.id !== id);
  persistConfig();
}
