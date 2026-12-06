// API keys in settings never go into the settings file, which people read, share and paste into issues. They stay
// in the database (owner-only), the way an editor keeps secrets apart from settings.json. A key typed into the file by
// hand is ignored with a warning: the app's own fields are the one place to set it.
import type { AppSettings } from "../../shared/protocol";
import { db, json } from "./connection";

export interface Secrets {
  tavilyApiKey: string;
  memoryEmbeddingApiKey: string;
  memoryRerankerApiKey: string;
}

const EMPTY: Secrets = { tavilyApiKey: "", memoryEmbeddingApiKey: "", memoryRerankerApiKey: "" };

export function secretsOf(s: Partial<AppSettings>): Partial<Secrets> {
  const out: Partial<Secrets> = {};
  if (typeof s.tavilyApiKey === "string") out.tavilyApiKey = s.tavilyApiKey;
  if (typeof s.memoryEmbedding?.apiKey === "string") out.memoryEmbeddingApiKey = s.memoryEmbedding.apiKey;
  if (typeof s.memoryReranker?.apiKey === "string") out.memoryRerankerApiKey = s.memoryReranker.apiKey;
  return out;
}

/** `raw` without any key fields, and the names of the ones that were there. */
export function withoutSecrets(raw: Record<string, unknown>): { values: Record<string, unknown>; found: string[] } {
  const values = { ...raw };
  const found: string[] = [];
  if ("tavilyApiKey" in values) { delete values.tavilyApiKey; found.push("tavilyApiKey"); }
  for (const key of ["memoryEmbedding", "memoryReranker"]) {
    const v = values[key];
    if (v && typeof v === "object" && !Array.isArray(v) && "apiKey" in v) {
      const { apiKey: _drop, ...rest } = v as Record<string, unknown>;
      values[key] = rest;
      found.push(`${key}.apiKey`);
    }
  }
  return { values, found };
}

export function withSecrets(s: AppSettings, k: Secrets): AppSettings {
  return {
    ...s,
    tavilyApiKey: k.tavilyApiKey,
    memoryEmbedding: { ...s.memoryEmbedding, apiKey: k.memoryEmbeddingApiKey },
    memoryReranker: { ...s.memoryReranker, apiKey: k.memoryRerankerApiKey },
  };
}

export function loadSecrets(): Secrets {
  const row = db.query("SELECT value FROM meta WHERE key = 'settings_secrets'").get() as { value: string } | null;
  const saved = json<Partial<Secrets>>(row?.value, {});
  const out = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as (keyof Secrets)[]) if (typeof saved[key] === "string") out[key] = saved[key]!;
  return out;
}

export function saveSecrets(k: Secrets) {
  db.run("INSERT INTO meta (key, value) VALUES ('settings_secrets', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(k)]);
}
