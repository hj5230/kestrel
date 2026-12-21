// Surfaces semantically/lexically relevant past Kestrel sessions inside `memory_recall`, plus a compact
// pointer to recent main sessions not yet consolidated by the background `memory-journal` routine.
import path from "node:path";
import type { AppSettings } from "../../shared/protocol";
import { appInfo } from "../app-info";
import * as store from "../db";
import { searchSessionsHybrid, type HybridSessionHit } from "../history/semantic";
import { escaped } from "./disclose";
import type { RecallWindowState } from "./recall";

export interface UnconsolidatedSession {
  id: string;
  title: string;
  updatedAt: number;
}

export interface RecalledSessionGroup {
  sessionId: string;
  title: string;
  updatedAt: number;
  bestScore: number;
  turns: { seq: number; score: number; snippet: string }[];
}

function resolveDataDir(): string {
  try {
    return appInfo().dataDir;
  } catch {
    return path.dirname(store.dbPath || "/tmp/kestrel");
  }
}

function journalLastCursorAt(now: number): number {
  try {
    const row = store.db.query("SELECT state_json FROM routines WHERE id = 'memory-journal'").get() as { state_json?: string } | null;
    if (row?.state_json) {
      const parsed = JSON.parse(row.state_json);
      if (typeof parsed?.lastCursorAt === "number" && parsed.lastCursorAt > 0) return parsed.lastCursorAt;
    }
  } catch {}
  return now - 4 * 3600_000;
}

/** Main conversations with user/assistant activity newer than the last `memory-journal` cursor (within 24h). */
export function listUnconsolidatedSessions(excludeSessionId: string, now = Date.now(), limit = 5): UnconsolidatedSession[] {
  const since = Math.max(now - 86_400_000, journalLastCursorAt(now));
  try {
    const rows = store.db
      .query(
        `SELECT s.id, s.title, MAX(m.created_at) AS last_msg_at
         FROM sessions s JOIN messages m ON m.session_id = s.id
         WHERE s.kind = 'main' AND s.id != ? AND m.role IN ('user', 'assistant') AND m.created_at > ?
         GROUP BY s.id
         ORDER BY last_msg_at DESC
         LIMIT ?`,
      )
      .all(excludeSessionId, since, limit) as { id: string; title: string; last_msg_at: number }[];
    return rows.map((r) => ({ id: r.id, title: r.title || "untitled", updatedAt: r.last_msg_at }));
  } catch {
    return [];
  }
}

const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

export async function recallRelatedSessions(opts: {
  settings: AppSettings;
  sessionId: string;
  queryText: string;
  windowState: RecallWindowState;
  signal?: AbortSignal;
}): Promise<{ groups: RecalledSessionGroup[]; dedupSkipped: number }> {
  const { settings, sessionId, queryText, windowState, signal } = opts;
  const q = queryText.trim();
  if (!q) return { groups: [], dedupSkipped: 0 };

  const minScore = settings.memorySessionMinScore ?? 0.3;
  let hits: HybridSessionHit[] = [];
  try {
    const res = await searchSessionsHybrid({
      settings,
      dataDir: resolveDataDir(),
      query: q.slice(-2500),
      limit: 10,
      source: "kestrel",
      excludeSessionId: sessionId,
      signal,
    });
    hits = res.hits.filter((h) => h.score >= minScore);
  } catch (e) {
    if (signal?.aborted) throw e;
    return { groups: [], dedupSkipped: 0 };
  }

  const bySession = new Map<string, RecalledSessionGroup>();
  let dedupSkipped = 0;
  for (const h of hits) {
    if (windowState.exposed.has(`session:${h.sessionId}`)) {
      dedupSkipped++;
      continue;
    }
    let g = bySession.get(h.sessionId);
    if (!g) {
      if (bySession.size >= 3) continue;
      g = { sessionId: h.sessionId, title: h.title || "untitled", updatedAt: h.updatedAt, bestScore: h.score, turns: [] };
      bySession.set(h.sessionId, g);
    }
    if (h.score > g.bestScore) g.bestScore = h.score;
    if (g.turns.length < 2 && !g.turns.some((t) => t.seq === h.seq)) {
      g.turns.push({ seq: h.seq, score: h.score, snippet: h.snippet });
    }
  }

  const groups = [...bySession.values()].sort((a, b) => b.bestScore - a.bestScore);
  for (const g of groups) g.turns.sort((a, b) => a.seq - b.seq);
  return { groups, dedupSkipped };
}

export function formatRecalledSession(g: RecalledSessionGroup): string {
  const turns = g.turns
    .map((t) => {
      const body = t.snippet.length > 520 ? `${t.snippet.slice(0, 520)}…` : t.snippet;
      return `${t.seq >= 0 ? `[seq#${t.seq} score=${t.score.toFixed(2)}]\n` : ""}${escaped(body)}`;
    })
    .join("\n---\n");
  return `<session id="${escaped(g.sessionId)}" title="${escaped(g.title)}" updated="${stamp(g.updatedAt)}" score="${g.bestScore.toFixed(2)}">\n${turns}\n</session>`;
}
