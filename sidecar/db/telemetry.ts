// Structured memory & routine telemetry persisted in SQLite for A/B review, plus exposure/open counters.
import type { MemoryGovernanceEvent, MemoryMetricsSummary, MemoryStats } from "../../shared/protocol";
import { logger } from "../log";
import { db, json } from "./connection";

const log = logger("memory-telemetry");

export function recordMemoryEvent(
  eventType: string,
  payload: Record<string, unknown>,
  opts: { sessionId?: string; turnSeq?: number; durationMs?: number } = {},
) {
  const now = Date.now();
  try {
    db.run(
      "INSERT INTO memory_events (session_id, turn_seq, event_type, payload_json, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [opts.sessionId ?? null, opts.turnSeq ?? null, eventType, JSON.stringify(payload), opts.durationMs !== undefined ? Math.round(opts.durationMs) : null, now],
    );
  } catch (e) {
    log.warn("failed to persist memory_event", { eventType, error: e });
  }
  log.info(eventType, { sessionId: opts.sessionId, turnSeq: opts.turnSeq, ms: opts.durationMs, ...payload });
}

export function recordImpressions(memoryIds: string[], now = Date.now()) {
  if (!memoryIds.length) return;
  const unique = [...new Set(memoryIds)];
  const stmt = db.prepare(
    `INSERT INTO memory_stats (memory_id, impressions, opens, last_exposed_at, last_opened_at)
     VALUES (?, 1, 0, ?, 0)
     ON CONFLICT(memory_id) DO UPDATE SET impressions = impressions + 1, last_exposed_at = excluded.last_exposed_at`,
  );
  db.transaction(() => {
    for (const id of unique) stmt.run(id, now);
  })();
}

export function recordOpens(memoryIds: string[], now = Date.now()) {
  if (!memoryIds.length) return;
  const unique = [...new Set(memoryIds)];
  const stmt = db.prepare(
    `INSERT INTO memory_stats (memory_id, impressions, opens, last_exposed_at, last_opened_at)
     VALUES (?, 0, 1, 0, ?)
     ON CONFLICT(memory_id) DO UPDATE SET opens = opens + 1, last_opened_at = excluded.last_opened_at`,
  );
  db.transaction(() => {
    for (const id of unique) stmt.run(id, now);
  })();
}

export function getMemoryStatsMap(): Map<string, MemoryStats> {
  const rows = db.query("SELECT memory_id, impressions, opens, last_exposed_at, last_opened_at FROM memory_stats").all() as any[];
  const out = new Map<string, MemoryStats>();
  for (const r of rows) {
    out.set(r.memory_id, {
      memoryId: r.memory_id,
      impressions: r.impressions,
      opens: r.opens,
      lastExposedAt: r.last_exposed_at,
      lastOpenedAt: r.last_opened_at,
    });
  }
  return out;
}

export function recordGovernanceEvent(e: {
  memoryId: string;
  locator: string;
  action: MemoryGovernanceEvent["action"];
  targetId?: string | null;
  summary: string;
}) {
  db.run(
    "INSERT INTO memory_governance_events (memory_id, locator, action, target_id, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [e.memoryId, e.locator, e.action, e.targetId ?? null, e.summary, Date.now()],
  );
}

export function listGovernanceEventsSince(sinceMs: number, limit = 50): MemoryGovernanceEvent[] {
  const rows = db
    .query("SELECT id, memory_id, locator, action, target_id, summary, created_at FROM memory_governance_events WHERE created_at > ? ORDER BY created_at ASC LIMIT ?")
    .all(sinceMs, limit) as any[];
  return rows.map((r) => ({
    id: r.id,
    memoryId: r.memory_id,
    locator: r.locator,
    action: r.action,
    targetId: r.target_id,
    summary: r.summary,
    createdAt: r.created_at,
  }));
}

export function memoryMetricsSummary(
  days: number,
  corpusNotes: { id: string; kind: string; content: string }[],
): MemoryMetricsSummary {
  const since = days > 0 ? Date.now() - days * 86_400_000 : 0;
  const events = db
    .query("SELECT event_type, payload_json, duration_ms FROM memory_events WHERE created_at >= ?")
    .all(since) as { event_type: string; payload_json: string; duration_ms: number | null }[];

  let totalTurns = 0, withRecall = 0, totalTools = 0, totalTurnCost = 0, totalIn = 0, totalCacheRead = 0;
  let recallMsSum = 0, recallCount = 0;
  let memSearches = 0, memSearchMs = 0, sesSearches = 0, sesSearchMs = 0, fallbackCount = 0;
  let writesTotal = 0, writeErrors = 0;
  const byCaller: Record<string, number> = {};
  const errorReasons = new Map<string, number>();
  const chImp = new Map<string, number>();
  const chOpen = new Map<string, number>();

  for (const ev of events) {
    const p = json<Record<string, any>>(ev.payload_json, {});
    if (ev.event_type === "turn_memory_summary") {
      totalTurns++;
      if (p.calledRecall) withRecall++;
      totalTools += Number(p.totalToolCalls ?? 0);
      totalTurnCost += Number(p.cost ?? 0);
      totalIn += Number(p.inputTokens ?? 0);
      totalCacheRead += Number(p.cacheReadTokens ?? 0);
    } else if (ev.event_type === "recall") {
      recallCount++;
      recallMsSum += Number(ev.duration_ms ?? 0);
      const byCh = p.returnedByChannel as Record<string, string[]> | undefined;
      if (byCh) {
        for (const [ch, ids] of Object.entries(byCh)) {
          chImp.set(ch, (chImp.get(ch) ?? 0) + (Array.isArray(ids) ? ids.length : 0));
        }
      }
    } else if (ev.event_type === "read") {
      const attrs = Array.isArray(p.attribution) ? p.attribution : [];
      for (const a of attrs) {
        if (a?.source === "recall" && typeof a.recallChannel === "string") {
          chOpen.set(a.recallChannel, (chOpen.get(a.recallChannel) ?? 0) + 1);
        }
      }
    } else if (ev.event_type === "search") {
      memSearches++;
      memSearchMs += Number(ev.duration_ms ?? 0);
      if (p.fallbackUsed) fallbackCount++;
    } else if (ev.event_type === "session_search") {
      sesSearches++;
      sesSearchMs += Number(ev.duration_ms ?? 0);
      if (p.fallbackUsed) fallbackCount++;
    } else if (ev.event_type === "write") {
      writesTotal++;
      const caller = String(p.caller ?? "foreground");
      byCaller[caller] = (byCaller[caller] ?? 0) + 1;
      if (p.validationError) {
        writeErrors++;
        const reason = String(p.validationError).slice(0, 120);
        errorReasons.set(reason, (errorReasons.get(reason) ?? 0) + 1);
      }
    }
  }

  const channels = ["session", "entity", "context", "baseline", "recent", "popular"];
  const recallChannels = channels.map((channel) => {
    const impressions = chImp.get(channel) ?? 0;
    const opens = chOpen.get(channel) ?? 0;
    return { channel, impressions, opens, ctr: impressions > 0 ? Number((opens / impressions).toFixed(3)) : 0 };
  });

  const runRow = db
    .query(
      `SELECT COUNT(*) total,
         SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) succeeded,
         SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) skipped,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) failed,
         COALESCE(SUM(usage_cost), 0) cost
       FROM routine_runs WHERE started_at >= ?`,
    )
    .get(since) as any;

  const statsMap = getMemoryStatsMap();
  const byKind: Record<string, number> = {};
  let dormantCount = 0;
  let charsSum = 0;
  for (const n of corpusNotes) {
    byKind[n.kind] = (byKind[n.kind] ?? 0) + 1;
    charsSum += n.content.length;
    const st = statsMap.get(n.id);
    if (st && st.impressions >= 6 && st.opens === 0) dormantCount++;
  }

  return {
    days,
    turns: {
      total: totalTurns,
      withRecall,
      adoptionRate: totalTurns > 0 ? Number((withRecall / totalTurns).toFixed(3)) : 0,
      avgRecallMs: recallCount > 0 ? Math.round(recallMsSum / recallCount) : 0,
      avgToolCalls: totalTurns > 0 ? Number((totalTools / totalTurns).toFixed(2)) : 0,
      avgCost: totalTurns > 0 ? Number((totalTurnCost / totalTurns).toFixed(4)) : 0,
      cacheReadRatio: totalIn + totalCacheRead > 0 ? Number((totalCacheRead / (totalIn + totalCacheRead)).toFixed(3)) : 0,
    },
    recallChannels,
    search: {
      memorySearches: memSearches,
      sessionSearches: sesSearches,
      avgMemorySearchMs: memSearches > 0 ? Math.round(memSearchMs / memSearches) : 0,
      avgSessionSearchMs: sesSearches > 0 ? Math.round(sesSearchMs / sesSearches) : 0,
      fallbackCount,
    },
    writes: {
      total: writesTotal,
      byCaller,
      validationErrors: writeErrors,
      topErrors: [...errorReasons.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([reason, count]) => ({ reason, count })),
    },
    routines: {
      totalRuns: Number(runRow?.total ?? 0),
      succeeded: Number(runRow?.succeeded ?? 0),
      skipped: Number(runRow?.skipped ?? 0),
      failed: Number(runRow?.failed ?? 0),
      totalCost: Number(Number(runRow?.cost ?? 0).toFixed(4)),
    },
    corpus: {
      total: corpusNotes.length,
      byKind,
      dormantCount,
      avgContentChars: corpusNotes.length > 0 ? Math.round(charsSum / corpusNotes.length) : 0,
    },
  };
}
