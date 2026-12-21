// Multi-channel memory retrieval: dense vectors + lexical + tag/alias exact match, RRF fusion, optional reranker.
import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import type { AppSettings, MemoryEntry, MemoryKind, MemoryStatus } from "../shared/protocol";
import { allMemories, hashMemory, memoryDir, memorySnapshot, migrateMemories } from "./memory";
import { memoryConfigured } from "./memory-config";
import { st } from "./i18n";
import { SharedMemoryWork } from "./memory-work";
import { embedTexts, rerankTexts, memoryChunks, embedChunks, memoryDocument } from "./memory/models";
import { logger } from "./log";

const log = logger("memory");
export { embedTexts, rerankTexts, memoryChunks, memoryDocument } from "./memory/models";
export { discloseMemory, discloseSearchResults } from "./memory/disclose";

let index: Database | null = null;
let root = "";
const work = new SharedMemoryWork();
let error: string | null = null;
let migrated = 0;
let verified = "";
let verifiedAt = 0;
let generation = 0;

function cache(): Database {
  const next = memoryDir();
  if (index && root === next) return index;
  cancelMemoryWork();
  root = next;
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = path.join(root, ".index-v2.sqlite");
  index = new Database(file);
  fs.chmodSync(file, 0o600);
  index.run("PRAGMA journal_mode = WAL");
  index.run("CREATE TABLE IF NOT EXISTS vectors (id TEXT NOT NULL, revision TEXT NOT NULL, model TEXT NOT NULL, vector BLOB NOT NULL, dimension INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id, model))");
  if (!(index.query("PRAGMA table_info(vectors)").all() as { name: string }[]).some((c) => c.name === "dimension")) {
    index.run("ALTER TABLE vectors ADD COLUMN dimension INTEGER NOT NULL DEFAULT 0");
  }
  error = null;
  migrated = 0;
  verified = "";
  verifiedAt = 0;
  return index;
}

export function initializeMemory() {
  cache();
  migrated += migrateMemories();
}

export const embeddingKey = (s: AppSettings) => hashMemory(JSON.stringify(["chunks900-float32-v2", s.memoryEmbedding.api, s.memoryEmbedding.url, s.memoryEmbedding.model]));
export const memoryConfigKey = (s: AppSettings) => hashMemory(JSON.stringify([s.memoryEnabled, s.memoryEmbedding, s.memoryReranker, s.memoryMinScore]));
const preparationKey = (s: AppSettings) => `prepare:${memoryDir()}:${memoryConfigKey(s)}`;

export function cancelMemoryWork() {
  generation++;
  work.cancel();
  try { index?.close(); } catch {}
  index = null; root = ""; verified = ""; verifiedAt = 0; error = null;
}

export function assertMemoryConfigured(s: AppSettings) {
  if (!s.memoryEnabled) throw new Error(st("memoryDisabled"));
  if (!memoryConfigured(s)) throw new Error(st("memoryUnconfigured"));
}

export async function indexMemories(s: AppSettings, signal?: AbortSignal) {
  if (!s.memoryEnabled || !memoryConfigured(s)) return;
  initializeMemory();
  return work.run(`index:${memoryDir()}:${embeddingKey(s)}`, async (sharedSignal) => {
    try {
      const db = cache();
      const key = embeddingKey(s);
      const all = allMemories();
      const rows = db.query("SELECT id, revision FROM vectors WHERE model = ?").all(key) as { id: string; revision: string }[];
      const known = new Map(rows.map((r) => [r.id, r.revision]));
      const missing = all.filter((m) => known.get(m.id) !== m.revision);
      for (let start = 0; start < missing.length; start += 16) {
        const batch = missing.slice(start, start + 16);
        const chunks = batch.map((m) => memoryChunks(memoryDocument(m)));
        const vectors = await embedChunks(s, chunks.flat(), sharedSignal);
        sharedSignal.throwIfAborted();
        let offset = 0;
        const packed = chunks.map((parts) => {
          const values = vectors.slice(offset, offset + parts.length).flat();
          offset += parts.length;
          return new Uint8Array(new Float32Array(values).buffer);
        });
        const current = new Map(allMemories().map((m) => [m.id, m.revision]));
        db.transaction(() => batch.forEach((m, i) => {
          if (current.get(m.id) === m.revision) {
            db.run("INSERT OR REPLACE INTO vectors (id, revision, model, vector, dimension) VALUES (?, ?, ?, ?, ?)", [m.id, m.revision, key, packed[i], vectors[0].length]);
          }
        }))();
      }
      const live = new Set(allMemories().map((m) => m.id));
      for (const row of db.query("SELECT DISTINCT id FROM vectors").all() as { id: string }[]) {
        if (!live.has(row.id)) db.run("DELETE FROM vectors WHERE id = ?", [row.id]);
      }
    } catch (e) { if (!sharedSignal.aborted) error = e instanceof Error ? e.message : String(e); throw e; }
  }, signal);
}

export async function testMemoryModels(s: AppSettings, signal?: AbortSignal) {
  assertMemoryConfigured(s);
  await embedTexts(s, ["Memory connection test"], signal);
  await rerankTexts(s, "Memory connection test", ["Saved personal context", "Unrelated example"], signal);
}

export async function prepareMemory(s: AppSettings, signal?: AbortSignal) {
  assertMemoryConfigured(s);
  initializeMemory();
  return work.run(preparationKey(s), async (sharedSignal) => {
    error = null;
    try {
      await testMemoryModels(s, sharedSignal);
      await indexMemories(s, sharedSignal);
      sharedSignal.throwIfAborted();
      verified = memoryConfigKey(s);
      verifiedAt = Date.now();
      error = null;
      log.info("memory is ready");
    } catch (e) {
      if (!sharedSignal.aborted) {
        error = e instanceof Error ? e.message : String(e);
        log.warn("memory could not be prepared", { error: e });
      }
      throw e;
    }
  }, signal);
}

export function memoryStatus(s: AppSettings): MemoryStatus {
  try {
    initializeMemory();
    const notes = allMemories();
    const rows = cache().query("SELECT id, revision FROM vectors WHERE model = ?").all(embeddingKey(s)) as { id: string; revision: string }[];
    const known = new Map(rows.map((r) => [r.id, r.revision]));
    const indexed = notes.filter((n) => known.get(n.id) === n.revision).length;
    const state = !s.memoryEnabled ? "disabled" : !memoryConfigured(s) ? "unconfigured" : work.active ? "indexing" : error ? "error" : indexed === notes.length && verified === memoryConfigKey(s) ? "ready" : "indexing";
    return { state, total: notes.length, indexed, error, pending: 0, failed: 0, saveError: null, migrated };
  } catch (e) {
    return { state: "error", total: 0, indexed: 0, error: e instanceof Error ? e.message : String(e), pending: 0, failed: 0, saveError: null, migrated };
  }
}

function words(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const tokens = normalized.match(/[a-z0-9_-]+|[\p{Script=Han}]+/gu) ?? [];
  return [...new Set(tokens.flatMap((t) => /\p{Script=Han}/u.test(t) && t.length > 2 ? [...t].slice(1).map((_, i) => t.slice(i, i + 2)) : [t]))];
}

export interface MemoryHit { note: MemoryEntry; score: number }
export interface MemoryRecall {
  hits: MemoryHit[];
  topics: { topic: string; count: number }[];
  snapshot: string;
  channelHits: { dense: number; lexical: number; tagAlias: number };
  fallbackUsed: boolean;
}

export interface RecallOptions {
  topic?: string;
  kind?: MemoryKind;
  tags?: string[];
  when?: string;
  excludeKinds?: MemoryKind[];
  limit?: number;
  signal?: AbortSignal;
}

function matchesFilter(m: MemoryEntry, opts: RecallOptions): boolean {
  if ((opts.topic && m.topic !== opts.topic) || (opts.kind && m.kind !== opts.kind) || opts.excludeKinds?.includes(m.kind)) return false;
  if (opts.when && (!m.when || !m.when.includes(opts.when.trim()))) return false;
  if (opts.tags?.length) {
    const noteTags = new Set(m.tags.map((t) => t.toLowerCase()));
    for (const wanted of opts.tags) {
      const w = wanted.normalize("NFKC").trim().toLowerCase();
      if (w && ![...noteTags].some((nt) => nt === w || nt.startsWith(`${w}/`))) return false;
    }
  }
  return true;
}

export async function recallMemory(s: AppSettings, query: string, opts: RecallOptions = {}): Promise<MemoryRecall> {
  if (!s.memoryEnabled) throw new Error(st("memoryDisabled"));
  initializeMemory();
  const all = allMemories();
  const notes = all.filter((m) => matchesFilter(m, opts));
  const counts = new Map<string, number>();
  all.forEach((m) => counts.set(m.topic, (counts.get(m.topic) ?? 0) + 1));
  const topics = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([topic, count]) => ({ topic, count }));
  const snapshot = memorySnapshot();
  if (!notes.length) {
    return { hits: [], topics, snapshot, channelHits: { dense: 0, lexical: 0, tagAlias: 0 }, fallbackUsed: false };
  }

  const qNorm = query.normalize("NFKC").toLowerCase();
  const terms = words(query);
  const lexical = notes.map((m) => {
    const body = memoryDocument(m).normalize("NFKC").toLowerCase();
    return { m, score: terms.reduce((sum, t) => sum + (body.includes(t) ? 1 : 0), 0) };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);

  const tagAlias = notes.map((m) => {
    let score = 0;
    for (const a of m.aliases) {
      const al = a.normalize("NFKC").toLowerCase();
      if (al.length >= 2 && qNorm.includes(al)) score += 6;
    }
    for (const tag of m.tags) {
      const val = tag.slice(tag.indexOf(":") + 1).toLowerCase();
      if (val.length >= 2 && qNorm.includes(val)) score += 4;
    }
    if (opts.tags?.length) score += 3;
    return { m, score };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);

  let dense: { m: MemoryEntry; score: number }[] = [];
  let fallbackUsed = false;
  const canUseModels = memoryConfigured(s);
  if (canUseModels) {
    try {
      await indexMemories(s, opts.signal);
      const queries = await embedChunks(s, memoryChunks(query || opts.topic || "Saved personal context"), opts.signal);
      const dim = queries[0].length;
      const vectors = new Map((cache().query("SELECT id, revision, vector, dimension FROM vectors WHERE model = ?").all(embeddingKey(s)) as { id: string; revision: string; vector: Uint8Array; dimension: number }[]).map((r) => [r.id, r]));
      dense = notes.map((m) => {
        const row = vectors.get(m.id);
        if (!row || row.revision !== m.revision || row.dimension !== dim) return { m, score: -1 };
        const vec = new Float32Array(Uint8Array.from(row.vector).buffer);
        let best = -Infinity;
        for (let offset = 0; offset < vec.length; offset += dim) {
          for (const q of queries) {
            let dot = 0;
            for (let i = 0; i < dim; i++) dot += vec[offset + i] * q[i];
            if (dot > best) best = dot;
          }
        }
        return { m, score: best };
      }).filter((r) => r.score > -0.5).sort((a, b) => b.score - a.score);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      fallbackUsed = true;
      log.warn("dense retrieval failed, falling back to lexical+tag", { error: e });
    }
  } else {
    fallbackUsed = true;
  }

  const fused = new Map<string, { note: MemoryEntry; score: number }>();
  for (const ranking of [dense, lexical, tagAlias]) {
    ranking.slice(0, 40).forEach(({ m }, i) => {
      const row = fused.get(m.id) ?? { note: m, score: 0 };
      row.score += 1 / (60 + i + 1);
      fused.set(m.id, row);
    });
  }
  const candidates = (fused.size ? [...fused.values()].sort((a, b) => b.score - a.score).map((r) => r.note) : notes.slice(0, 20)).slice(0, 40);
  const limit = opts.limit ?? 12;

  let hits: MemoryHit[];
  const rrfFallback = () => {
    const maxRrf = fused.size ? Math.max(...[...fused.values()].map((v) => v.score), 0.001) : 1;
    return candidates.slice(0, limit).map((note) => ({ note, score: Number(((fused.get(note.id)?.score ?? 0) / maxRrf).toFixed(3)) }));
  };
  if (canUseModels && !fallbackUsed && candidates.length) {
    try {
      const ranked = await rerankTexts(s, query || opts.topic || "Saved personal context", candidates.map(memoryDocument), opts.signal);
      hits = ranked.slice(0, limit).map((r) => ({ note: candidates[r.index], score: r.score }));
      error = null; verified = memoryConfigKey(s); verifiedAt = Date.now();
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      fallbackUsed = true;
      log.warn("rerank failed, falling back to RRF ranking", { error: e });
      hits = rrfFallback();
    }
  } else {
    hits = rrfFallback();
  }
  return { hits, topics, snapshot, channelHits: { dense: dense.length, lexical: lexical.length, tagAlias: tagAlias.length }, fallbackUsed };
}

export async function requireMemory(s: AppSettings, signal?: AbortSignal) {
  if (!s.memoryEnabled) throw new Error(st("memoryDisabled"));
  if (memoryConfigured(s) && (verified !== memoryConfigKey(s) || Date.now() - verifiedAt > 30000 || error)) {
    try { await prepareMemory(s, signal); } catch (e) { log.warn("memory model warmup skipped", { error: e }); }
  }
}

export function resetMemoryIndex() {
  cache().run("DELETE FROM vectors");
  verified = "";
  verifiedAt = 0;
  error = null;
}
