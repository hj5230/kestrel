// Model facts (context, output limit, prices, effort lists) from the models.dev catalog, cached in
// the data folder and refreshed daily, plus the local Codex cache for ChatGPT-subscription slugs.
// Only fields still at their generic default are filled, so values a person set survive a refresh.
import fs from "node:fs";
import path from "node:path";
import { sortEfforts } from "../shared/effort";
import type { Modalities, ProviderKind } from "../shared/protocol";
import { readCodexRows, codexRow, type CodexRow } from "./catalog/codex";
import { logger } from "./log";

const log = logger("catalog");
export { readCodexRows } from "./catalog/codex";
export { planBackfill, locksFor } from "./catalog/backfill";

const CATALOG_URL = "https://models.dev/api.json";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const CONTEXT_DEFAULT = 128_000;
export const MAX_DEFAULT = 16_384;

/** What one catalog row knows. `efforts` is empty when the model has no effort enum (a switch or a token budget). */
export interface CatalogFacts {
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  vision?: boolean;
  reasoning?: boolean;
  modalities?: Modalities | null;
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
  efforts: string[];
  effortDefault?: string | null;
}

interface Entry {
  name?: string;
  contextWindow: number;
  maxTokens: number;
  vision: boolean;
  reasoning: boolean;
  modalities: Modalities | null;
  cost: CatalogFacts["cost"];
  efforts: string[];
}

const KINDS = ["text", "image", "file", "audio", "video"];
/** Catalog spellings of a kind: models.dev says "pdf" for documents. */
const ALIASES: Record<string, string> = { pdf: "file", application: "file", document: "file" };

/** "image/png" and "image" are both image; unknown kinds are dropped, the order is always KINDS'. */
export function modalityList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(raw.map((item) => { const kind = String(item).toLowerCase().split("/")[0]!.trim(); return ALIASES[kind] ?? kind; }));
  return KINDS.filter((kind) => seen.has(kind));
}

const OFFICIAL: Partial<Record<ProviderKind, string>> = {
  anthropic: "anthropic",
  openai: "openai",
  google: "google",
  deepseek: "deepseek",
  openrouter: "openrouter",
  ollama: "ollama",
};

let byProvider = new Map<string, Map<string, Entry>>();
let byApi = new Map<string, string>();
let byModelId = new Map<string, Entry[]>();
let loaded = false;

export function endpointKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return "";
  }
}

/** Ids to try, most specific first: the raw id, without a vendor prefix, without `[1m]`, without a date suffix. */
export function modelKeys(id: string): string[] {
  const raw = id.trim();
  const bare = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  const noLong = bare.replace(/\[1m\]$/i, "");
  const noDate = noLong.replace(/-\d{4}-?\d{2}-?\d{2}$/, "").replace(/-\d{8}$/, "");
  return [...new Set([raw, bare, noLong, noDate].filter(Boolean))];
}

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}

function parseEntry(model: any): Entry | null {
  const contextWindow = num(model?.limit?.context);
  if (!contextWindow) return null;
  const efforts: string[] = [];
  for (const option of model?.reasoning_options ?? []) {
    if (option?.type !== "effort" || !Array.isArray(option.values)) continue;
    for (const value of option.values) if (typeof value === "string" && value.trim()) efforts.push(value);
  }
  const input: string[] = model?.modalities?.input ?? [];
  const inputs = modalityList(input);
  const outputs = modalityList(model?.modalities?.output);
  const cost = model?.cost;
  const priced = cost && (num(cost.input) > 0 || num(cost.output) > 0);
  return {
    name: typeof model?.name === "string" ? model.name : undefined,
    contextWindow,
    maxTokens: num(model?.limit?.output),
    vision: input.some((item) => String(item).includes("image")) || model?.attachment === true,
    reasoning: !!model?.reasoning || efforts.length > 0,
    modalities: inputs.length ? { input: inputs, output: outputs.length ? outputs : ["text"] } : null,
    efforts: sortEfforts(efforts),
    cost: priced
      ? { input: num(cost.input), output: num(cost.output), cacheRead: num(cost.cache_read), cacheWrite: num(cost.cache_write) }
      : null,
  };
}

/** Replaces the in-memory index. `raw` is the body of https://models.dev/api.json. */
export function installCatalog(raw: unknown): void {
  byProvider = new Map();
  byApi = new Map();
  byModelId = new Map();
  loaded = true;
  if (!raw || typeof raw !== "object") return;
  for (const [providerId, provider] of Object.entries(raw as Record<string, any>)) {
    const models = provider?.models;
    if (!models || typeof models !== "object") continue;
    const table = new Map<string, Entry>();
    for (const [id, model] of Object.entries(models)) {
      const entry = parseEntry(model);
      if (!entry) continue;
      table.set(id, entry);
      const list = byModelId.get(id) ?? [];
      list.push(entry);
      byModelId.set(id, list);
    }
    if (!table.size) continue;
    byProvider.set(providerId, table);
    const api = endpointKey(provider?.api ?? "");
    if (api && !byApi.has(api)) byApi.set(api, providerId);
  }
}

export function catalogLoaded(): boolean {
  return loaded;
}

function familyProvider(id: string, baseUrl: string): string | null {
  const s = id.toLowerCase();
  if (s.includes("claude")) return "anthropic";
  if (/gpt-|o\d/.test(s)) return "openai";
  if (s.includes("gemini")) return "google";
  if (s.includes("deepseek")) return "deepseek";
  if (s.includes("grok")) return "xai";
  if (s.includes("kimi")) return /moonshot\.cn|kimi\.com/i.test(baseUrl) ? "moonshotai-cn" : "moonshotai";
  if (s.includes("qwen")) return /dashscope.*aliyuncs|aliyuncs.*dashscope/i.test(baseUrl) ? "alibaba-cn" : "alibaba";
  return null;
}

function findIn(providerId: string | null | undefined, keys: string[]): Entry | null {
  if (!providerId) return null;
  const table = byProvider.get(providerId);
  if (!table) return null;
  for (const key of keys) {
    const hit = table.get(key);
    if (hit) return hit;
  }
  return null;
}

function pickEntry(kind: ProviderKind, baseUrl: string, keys: string[]): Entry | null {
  const fromUrl = findIn(byApi.get(endpointKey(baseUrl)), keys);
  if (fromUrl) return fromUrl;
  const official = findIn(OFFICIAL[kind], keys);
  if (official) return official;
  const family = findIn(familyProvider(keys[0] ?? "", baseUrl), keys);
  if (family) return family;
  for (const key of keys) {
    const hits = byModelId.get(key) ?? [];
    if (hits.length === 1) return hits[0]!;
  }
  return null;
}

/**
 * Facts for a model on a particular endpoint.
 * A ChatGPT/Codex subscription slug takes its effort list and context from the local Codex cache;
 * that serving config is not the public API card. Pass `codex` as an empty map to ignore the file.
 */
export function lookupFacts(kind: ProviderKind, baseUrl: string, id: string, codex?: Map<string, CodexRow> | "codex"): CatalogFacts | null {
  // Amazon Q entitlements and credit billing come from its authenticated model discovery.
  if (kind === "amazon-q") return null;
  const keys = modelKeys(id);
  const entry = loaded ? pickEntry(kind, baseUrl, keys) : null;
  const row = codexRow(codex === "codex" ? readCodexRows() : codex ?? new Map(), keys);
  if (!entry && !row) return null;
  const long = /\[1m\]$/i.test(id);
  let contextWindow = row?.contextWindow ?? entry?.contextWindow;
  if (long && contextWindow) contextWindow = Math.max(contextWindow, 1_000_000);
  const efforts = row ? row.efforts : (entry?.efforts ?? []);
  return {
    name: entry?.name,
    contextWindow,
    maxTokens: entry?.maxTokens || undefined,
    vision: row?.vision ?? entry?.vision,
    reasoning: row ? row.efforts.length > 0 : (entry?.reasoning ?? false),
    modalities: row?.input.length ? { input: row.input, output: entry?.modalities?.output ?? ["text"] } : (entry?.modalities ?? null),
    cost: entry?.cost ?? null,
    efforts,
    effortDefault: row?.effortDefault && efforts.includes(row.effortDefault) ? row.effortDefault : null,
  };
}

export function catalogPath(dataDir: string): string {
  return path.join(dataDir, "models-dev.json");
}

export function loadCatalogCache(dataDir: string): boolean {
  try {
    const parsed = JSON.parse(fs.readFileSync(catalogPath(dataDir), "utf8"));
    installCatalog(parsed?.catalog ?? parsed);
    return true;
  } catch {
    return false;
  }
}

export async function refreshCatalog(dataDir: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const file = catalogPath(dataDir);
  let fetchedAt = 0;
  try {
    fetchedAt = JSON.parse(fs.readFileSync(file, "utf8")).fetchedAt ?? 0;
  } catch {}
  if (loaded && fetchedAt && Date.now() - fetchedAt < MAX_AGE_MS) return false;
  try {
    const res = await fetchImpl(CATALOG_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const catalog = await res.json();
    installCatalog(catalog);
    log.info("model catalog refreshed", { fetchedBefore: fetchedAt ? new Date(fetchedAt).toISOString() : null });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ fetchedAt: Date.now(), catalog }));
    return true;
  } catch (e) {
    log.warn("model catalog download failed, using the saved copy", { loaded, error: e });
    if (!loaded) loadCatalogCache(dataDir);
    return false;
  }
}
