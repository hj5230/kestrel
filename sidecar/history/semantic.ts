// Multi-channel session search: FTS5 lexical + incremental dense scene vectors + rerank with graceful fallback.
import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import type { AppSettings, ChatMessage } from "../../shared/protocol";
import * as store from "../db";
import { memoryConfigured } from "../memory-config";
import { embedChunks, rerankTexts } from "../memory/models";
import { embeddingKey } from "../memory-retrieval";
import { freshHistory, searchHistory } from "./index";
import { logger } from "../log";

const log = logger("history-semantic");

let vecDb: Database | null = null;
let vecPath = "";
let indexing: Promise<void> | null = null;

export function openSessionVectorDb(dataDir: string) {
  const next = path.join(dataDir, ".session-vectors.sqlite");
  if (vecDb && vecPath === next) return vecDb;
  vecDb?.close();
  fs.mkdirSync(dataDir, { recursive: true });
  vecDb = new Database(next, { create: true });
  try { fs.chmodSync(next, 0o600); } catch {}
  vecDb.run("PRAGMA journal_mode = WAL");
  vecDb.run(`CREATE TABLE IF NOT EXISTS scene_vectors (
    key TEXT NOT NULL,
    model TEXT NOT NULL,
    session_id TEXT NOT NULL,
    source TEXT NOT NULL,
    title TEXT NOT NULL,
    seq INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    snippet TEXT NOT NULL,
    vector BLOB NOT NULL,
    dimension INTEGER NOT NULL,
    PRIMARY KEY (key, model)
  )`);
  vecPath = next;
  return vecDb;
}

function textOfMsg(m: ChatMessage): string {
  if (m.role === "user") return typeof m.content === "string" ? m.content : m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  if (m.role === "assistant") return m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return "";
}

interface SceneItem {
  key: string;
  sessionId: string;
  source: string;
  title: string;
  seq: number;
  updatedAt: number;
  snippet: string;
}

function collectKestrelScenes(maxNew = 200, excludeSessionId?: string): SceneItem[] {
  const sessions = store.db
    .query("SELECT id, title, updated_at FROM sessions WHERE kind = 'main' AND id != ? ORDER BY updated_at DESC LIMIT 80")
    .all(excludeSessionId ?? "") as { id: string; title: string; updated_at: number }[];
  const out: SceneItem[] = [];
  for (const s of sessions) {
    const msgs = store.loadMessages(s.id);
    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i].message.role !== "user") continue;
      const userTxt = textOfMsg(msgs[i].message).trim();
      if (userTxt.length < 4) continue;
      let prevTxt = "";
      for (let p = i - 1; p >= 0; p--) {
        if (msgs[p].message.role === "assistant") { prevTxt = textOfMsg(msgs[p].message).trim().slice(0, 260); break; }
      }
      let nextTxt = "";
      for (let n = i + 1; n < msgs.length; n++) {
        if (msgs[n].message.role === "assistant") { nextTxt = textOfMsg(msgs[n].message).trim().slice(0, 260); break; }
        if (msgs[n].message.role === "user") break;
      }
      const parts = [
        prevTxt ? `[Prev Assistant] ${prevTxt}` : "",
        `[User] ${userTxt.slice(0, 800)}`,
        nextTxt ? `[Next Assistant] ${nextTxt}` : "",
      ].filter(Boolean);
      out.push({
        key: `kestrel:${s.id}:${msgs[i].seq}`,
        sessionId: s.id,
        source: "kestrel",
        title: s.title || "untitled",
        seq: msgs[i].seq,
        updatedAt: s.updated_at,
        snippet: parts.join("\n"),
      });
      if (out.length >= maxNew) return out;
    }
  }
  return out;
}

export async function indexSessionScenes(s: AppSettings, dataDir: string, signal?: AbortSignal, excludeSessionId?: string): Promise<void> {
  if (!s.memoryEnabled || !memoryConfigured(s)) return;
  if (indexing) return indexing;
  indexing = (async () => {
    try {
      const db = openSessionVectorDb(dataDir);
      const model = embeddingKey(s);
      const scenes = collectKestrelScenes(250, excludeSessionId);
      const known = new Map(
        (db.query("SELECT key, snippet FROM scene_vectors WHERE model = ?").all(model) as { key: string; snippet: string }[]).map((r) => [r.key, r.snippet]),
      );
      // Re-index a turn once its `[Next Assistant]` reply arrives so fresh sessions aren't stuck half-indexed.
      const missing = scenes.filter((sc) => {
        const prev = known.get(sc.key);
        return prev === undefined || (!prev.includes("[Next Assistant]") && sc.snippet.includes("[Next Assistant]"));
      });
      for (let i = 0; i < missing.length; i += 16) {
        signal?.throwIfAborted();
        const batch = missing.slice(i, i + 16);
        const vecs = await embedChunks(s, batch.map((b) => `${b.title}\n${b.snippet}`), signal);
        const dim = vecs[0]?.length ?? 0;
        if (!dim) continue;
        const stmt = db.prepare("INSERT OR REPLACE INTO scene_vectors (key, model, session_id, source, title, seq, updated_at, snippet, vector, dimension) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        db.transaction(() => {
          batch.forEach((b, idx) => {
            stmt.run(b.key, model, b.sessionId, b.source, b.title, b.seq, b.updatedAt, b.snippet, new Uint8Array(new Float32Array(vecs[idx]).buffer), dim);
          });
        })();
      }
    } catch (e) {
      if (!signal?.aborted) log.warn("session scene indexing skipped", { error: e });
    }
  })().finally(() => { indexing = null; });
  return indexing;
}

export interface HybridSessionHit {
  sessionId: string;
  source: string;
  title: string;
  cwd?: string;
  seq: number;
  updatedAt: number;
  snippet: string;
  score: number;
  via: string;
}

export async function searchSessionsHybrid(opts: {
  settings: AppSettings;
  dataDir: string;
  query: string;
  limit: number;
  source: string;
  project?: string;
  excludeSessionId?: string;
  signal?: AbortSignal;
}): Promise<{ hits: HybridSessionHit[]; ftsCount: number; denseCount: number; fallbackUsed: boolean; incompleteExternal: boolean }> {
  const { settings, dataDir, query, limit, source, project, excludeSessionId, signal } = opts;
  const ftsHits: HybridSessionHit[] = [];
  if (source === "all" || source === "kestrel") {
    for (const h of store.searchMessages(query, Math.max(limit, 20), excludeSessionId, { natural: true })) {
      ftsHits.push({ sessionId: h.sessionId, source: "kestrel", title: h.title || "untitled", seq: h.seq, updatedAt: h.updatedAt, snippet: h.snippet, score: 0, via: "fts" });
    }
  }
  let incompleteExternal = false;
  if (source !== "kestrel") {
    const { complete } = await freshHistory();
    incompleteExternal = !complete;
    for (const h of searchHistory(query, { limit, source, project })) {
      const m = h.matches[0];
      ftsHits.push({ sessionId: h.key, source: h.source, title: h.title || "untitled", cwd: h.cwd, seq: m?.seq ?? 0, updatedAt: h.updatedAt, snippet: h.matches.map((x) => `${x.role}#${x.seq}: ${x.snippet}`).join("\n"), score: 0, via: "fts" });
    }
  }

  let denseHits: HybridSessionHit[] = [];
  let fallbackUsed = false;
  const canSemantic = settings.memoryEnabled && memoryConfigured(settings) && (source === "all" || source === "kestrel") && !project;
  if (canSemantic) {
    try {
      await indexSessionScenes(settings, dataDir, signal, excludeSessionId);
      const db = openSessionVectorDb(dataDir);
      const model = embeddingKey(settings);
      const rows = db.query("SELECT session_id, source, title, seq, updated_at, snippet, vector, dimension FROM scene_vectors WHERE model = ? AND session_id != ?").all(model, excludeSessionId ?? "") as any[];
      if (rows.length) {
        const [qVec] = await embedChunks(settings, [query.slice(0, 1500)], signal);
        const dim = qVec.length;
        denseHits = rows
          .filter((r) => r.dimension === dim)
          .map((r) => {
            const vec = new Float32Array(Uint8Array.from(r.vector).buffer);
            let dot = 0;
            for (let i = 0; i < dim; i++) dot += vec[i] * qVec[i];
            return { sessionId: r.session_id, source: r.source, title: r.title, seq: r.seq, updatedAt: r.updated_at, snippet: r.snippet, score: dot, via: "dense" };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, 30);
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      fallbackUsed = true;
      log.warn("session dense search failed, using FTS only", { error: e });
    }
  }

  // RRF merge
  const fused = new Map<string, { hit: HybridSessionHit; rrf: number }>();
  const addList = (list: HybridSessionHit[]) => {
    list.forEach((hit, i) => {
      const k = `${hit.sessionId}:${hit.seq}`;
      const prev = fused.get(k);
      if (prev) {
        prev.rrf += 1 / (60 + i + 1);
        if (prev.hit.via !== hit.via) prev.hit.via = "fts+dense";
      } else {
        fused.set(k, { hit: { ...hit }, rrf: 1 / (60 + i + 1) });
      }
    });
  };
  addList(ftsHits);
  addList(denseHits);
  const candidates = [...fused.values()].sort((a, b) => b.rrf - a.rrf).slice(0, 30);
  if (!candidates.length) {
    return { hits: [], ftsCount: ftsHits.length, denseCount: denseHits.length, fallbackUsed, incompleteExternal };
  }

  if (canSemantic && !fallbackUsed && candidates.length > 0) {
    try {
      const ranked = await rerankTexts(settings, query, candidates.map((c) => `${c.hit.title}\n${c.hit.snippet}`), signal);
      const hits = ranked.slice(0, limit).map((r) => ({ ...candidates[r.index].hit, score: r.score }));
      return { hits, ftsCount: ftsHits.length, denseCount: denseHits.length, fallbackUsed: false, incompleteExternal };
    } catch (e) {
      if (signal?.aborted) throw e;
      fallbackUsed = true;
    }
  }

  const maxRrf = Math.max(...candidates.map((c) => c.rrf), 0.001);
  return {
    hits: candidates.slice(0, limit).map((c) => ({ ...c.hit, score: Number((c.rrf / maxRrf).toFixed(3)) })),
    ftsCount: ftsHits.length,
    denseCount: denseHits.length,
    fallbackUsed,
    incompleteExternal,
  };
}
