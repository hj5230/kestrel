// Providers (with nested models), MCP servers, and one-time legacy SQLite migration helpers for the unified settings.json.
import type { McpServerConfig, Modalities, ModelConfig, ProviderConfig, ProviderKind } from "../../shared/protocol";
import { modalityList } from "../catalog";
import { db, json } from "./connection";

const PROVIDER_KINDS = new Set<ProviderKind>([
  "anthropic",
  "openai",
  "openai-compatible",
  "google",
  "deepseek",
  "openrouter",
  "amazon-q",
  "ollama",
]);

const MCP_TRANSPORTS = new Set<McpServerConfig["transport"]>(["stdio", "http", "sse"]);

export interface LegacySecrets {
  tavilyApiKey: string;
  memoryEmbeddingApiKey: string;
  memoryRerankerApiKey: string;
}

export type ConfigModel = Omit<ModelConfig, "providerId">;
export interface ConfigProvider extends ProviderConfig {
  models: ConfigModel[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const stringRecord = (v: unknown): Record<string, string> => {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === "string") out[k] = val;
  return out;
};

const stringArray = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function normalizeModalities(raw: { input?: unknown; output?: unknown } | null | undefined): Modalities | null {
  if (!raw || !isRecord(raw)) return null;
  const input = modalityList(raw.input);
  const output = modalityList(raw.output);
  return input.length ? { input, output: output.length ? output : ["text"] } : null;
}

/**
 * Once a model's modalities are known they decide whether it takes images: the vision flag is filled separately
 * by the catalog and the Codex cache and could disagree with them, which greyed out the image button for models
 * whose modalities list images (DeepSeek Flash). Older rows without modalities keep the stored flag.
 */
export function withVision(m: ModelConfig): ModelConfig {
  return m.modalities?.input.length ? { ...m, vision: m.modalities.input.includes("image") } : m;
}

export function normalizeProviderRecord(p: ProviderConfig): ProviderConfig {
  const legacy = (p.kind as string) === "kiro";
  const kind: ProviderKind = legacy ? "amazon-q" : PROVIDER_KINDS.has(p.kind) ? p.kind : "openai-compatible";
  const name = legacy && p.name === "Kiro" ? "Amazon Q" : p.name;
  return {
    id: p.id,
    kind,
    name,
    baseUrl: p.baseUrl ?? "",
    apiKey: p.apiKey ?? "",
    headers: stringRecord(p.headers),
    enabled: p.enabled !== false,
    createdAt: Number.isFinite(p.createdAt) && p.createdAt > 0 ? p.createdAt : Date.now(),
  };
}

function normalizeModelEntry(providerId: string, raw: unknown): ModelConfig | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const costRaw = isRecord(raw.cost) ? raw.cost : {};
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const efforts = raw.efforts == null ? null : Array.isArray(raw.efforts) ? stringArray(raw.efforts) : null;
  const modalities = raw.modalities ? normalizeModalities(raw.modalities as { input?: unknown; output?: unknown }) : null;
  const metadata = isRecord(raw.metadata) ? (raw.metadata as ModelConfig["metadata"]) : undefined;
  return withVision({
    providerId,
    id: raw.id,
    name: typeof raw.name === "string" && raw.name ? raw.name : raw.id,
    contextWindow: num(raw.contextWindow, 128000),
    maxTokens: num(raw.maxTokens, 16384),
    reasoning: Boolean(raw.reasoning),
    vision: Boolean(raw.vision),
    modalities,
    cost: {
      input: num(costRaw.input, 0),
      output: num(costRaw.output, 0),
      cacheRead: num(costRaw.cacheRead, 0),
      cacheWrite: num(costRaw.cacheWrite, 0),
    },
    enabled: raw.enabled !== false,
    efforts,
    effortDefault: typeof raw.effortDefault === "string" ? raw.effortDefault : null,
    locked: stringArray(raw.locked),
    metadataSource: raw.metadataSource === "codex" ? "codex" : "catalog",
    ...(metadata ? { metadata } : {}),
  });
}

export function normalizeProviders(raw: unknown): { providers: ProviderConfig[]; models: ModelConfig[] } | null {
  if (!Array.isArray(raw)) return null;
  const providers: ProviderConfig[] = [];
  const models: ModelConfig[] = [];
  const seenProviders = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id || seenProviders.has(item.id)) continue;
    const rawKind = typeof item.kind === "string" ? item.kind : "";
    if (rawKind !== "kiro" && !PROVIDER_KINDS.has(rawKind as ProviderKind)) continue;
    seenProviders.add(item.id);
    const provider = normalizeProviderRecord({
      id: item.id,
      kind: rawKind as ProviderKind,
      name: typeof item.name === "string" && item.name ? item.name : item.id,
      baseUrl: typeof item.baseUrl === "string" ? item.baseUrl : "",
      apiKey: typeof item.apiKey === "string" ? item.apiKey : "",
      headers: stringRecord(item.headers),
      enabled: item.enabled !== false,
      createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
    });
    providers.push(provider);
    if (Array.isArray(item.models)) {
      const seenModels = new Set<string>();
      for (const m of item.models) {
        const model = normalizeModelEntry(provider.id, m);
        if (!model || seenModels.has(model.id)) continue;
        seenModels.add(model.id);
        models.push(model);
      }
    }
  }
  return { providers, models };
}

export function serializeProviders(providers: ProviderConfig[], models: ModelConfig[]): ConfigProvider[] {
  const byProvider = new Map<string, ConfigModel[]>();
  for (const m of models) {
    const list = byProvider.get(m.providerId) ?? [];
    const { providerId: _drop, ...rest } = m;
    list.push(rest);
    byProvider.set(m.providerId, list);
  }
  return providers.map((p) => ({ ...p, models: byProvider.get(p.id) ?? [] }));
}

export function normalizeMcpServers(raw: unknown): McpServerConfig[] | null {
  if (!Array.isArray(raw)) return null;
  const out: McpServerConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : name;
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const url = typeof item.url === "string" ? item.url : "";
    const rawTransport = typeof item.transport === "string" ? item.transport : url ? "http" : "stdio";
    if (!MCP_TRANSPORTS.has(rawTransport as McpServerConfig["transport"])) continue;
    out.push({
      id,
      name,
      transport: rawTransport as McpServerConfig["transport"],
      command: typeof item.command === "string" ? item.command : "",
      args: stringArray(item.args),
      env: stringRecord(item.env),
      url,
      headers: stringRecord(item.headers),
      enabled: item.enabled !== false,
    });
  }
  return out;
}

export function readLegacySecretsFromDb(): LegacySecrets {
  const row = db.query("SELECT value FROM meta WHERE key = 'settings_secrets'").get() as { value: string } | null;
  const saved = json<Partial<LegacySecrets>>(row?.value, {});
  return {
    tavilyApiKey: typeof saved.tavilyApiKey === "string" ? saved.tavilyApiKey : "",
    memoryEmbeddingApiKey: typeof saved.memoryEmbeddingApiKey === "string" ? saved.memoryEmbeddingApiKey : "",
    memoryRerankerApiKey: typeof saved.memoryRerankerApiKey === "string" ? saved.memoryRerankerApiKey : "",
  };
}

export function readLegacyProvidersFromDb(): { providers: ProviderConfig[]; models: ModelConfig[] } {
  const providers: ProviderConfig[] = (db.query("SELECT * FROM providers ORDER BY created_at").all() as any[]).map((r) =>
    normalizeProviderRecord({
      id: r.id,
      kind: r.kind,
      name: r.name,
      baseUrl: r.base_url,
      apiKey: r.api_key,
      headers: json(r.headers, {}),
      enabled: !!r.enabled,
      createdAt: r.created_at,
    }),
  );
  const models: ModelConfig[] = (
    db.query("SELECT m.* FROM models m JOIN providers p ON p.id = m.provider_id ORDER BY p.created_at, m.sort, m.id").all() as any[]
  ).map((r) =>
    withVision({
      providerId: r.provider_id,
      id: r.id,
      name: r.name,
      contextWindow: r.context_window,
      maxTokens: r.max_tokens,
      reasoning: !!r.reasoning,
      vision: !!r.vision,
      modalities: r.modalities ? normalizeModalities(json(r.modalities, null)) : null,
      cost: { input: r.cost_input, output: r.cost_output, cacheRead: r.cost_cache_read, cacheWrite: r.cost_cache_write },
      enabled: !!r.enabled,
      efforts: r.efforts == null || r.efforts === "" ? null : json<string[]>(r.efforts, []),
      effortDefault: r.effort_default ?? null,
      locked: r.locked ? String(r.locked).split(",").filter(Boolean) : [],
      metadataSource: r.metadata_source === "codex" ? "codex" : "catalog",
      ...(r.metadata ? { metadata: json(r.metadata, undefined) } : {}),
    }),
  );
  return { providers, models };
}

export function readLegacyMcpFromDb(): McpServerConfig[] {
  return (db.query("SELECT * FROM mcp_servers ORDER BY created_at").all() as any[]).map((r) => ({
    id: r.id,
    name: r.name,
    transport: r.transport,
    command: r.command,
    args: json(r.args, []),
    env: json(r.env, {}),
    url: r.url,
    headers: json(r.headers, {}),
    enabled: !!r.enabled,
  }));
}
