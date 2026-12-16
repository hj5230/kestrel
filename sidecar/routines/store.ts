// SQLite store for built-in routines and their run history, each bound to a hidden `kind = 'routine'` session.
import type { RoutineInfo, RoutineKind, RoutineRunInfo } from "../../shared/protocol";
import * as store from "../db";
import { json } from "../db/connection";
import { HOME } from "../env";
import { createSession } from "../sessions";

const rowToRun = (r: any): RoutineRunInfo => ({
  id: r.id,
  routineId: r.routine_id,
  trigger: r.trigger,
  status: r.status,
  skippedReason: r.skipped_reason ?? null,
  startedAt: r.started_at,
  finishedAt: r.finished_at ?? null,
  durationMs: r.duration_ms ?? null,
  inputSummary: r.input_summary ?? null,
  outputSummary: r.output_summary ?? null,
  stats: json(r.stats_json, {}),
  usageInput: r.usage_input ?? 0,
  usageOutput: r.usage_output ?? 0,
  usageCacheRead: r.usage_cache_read ?? 0,
  usageCost: r.usage_cost ?? 0,
  error: r.error ?? null,
});

const rowToRoutine = (r: any, lastRun?: RoutineRunInfo | null): RoutineInfo => ({
  id: r.id,
  name: r.name,
  kind: r.kind as RoutineKind,
  enabled: !!r.enabled,
  sessionId: r.session_id,
  schedule: json(r.schedule_json, {}),
  state: json(r.state_json, {}),
  lastRunAt: r.last_run_at ?? null,
  nextRunAt: r.next_run_at ?? null,
  lastRun: lastRun ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const BUILTIN_ROUTINES: { id: string; name: string; kind: RoutineKind; sessionTitle: string; schedule: Record<string, unknown> }[] = [
  { id: "memory-journal", name: "Memory Journal (Day / Week / Month)", kind: "journal", sessionTitle: "[Routine] Memory Journal", schedule: { intervalHours: 4 } },
  { id: "memory-governance", name: "Memory Governance", kind: "governance", sessionTitle: "[Routine] Memory Governance", schedule: { dailyHour: 4 } },
];

export function ensureBuiltinRoutines(): RoutineInfo[] {
  const now = Date.now();
  for (const def of BUILTIN_ROUTINES) {
    const existing = store.db.query("SELECT * FROM routines WHERE id = ?").get(def.id) as any;
    if (existing && store.getSession(existing.session_id)) continue;
    const sess = createSession({
      kind: "routine",
      title: def.sessionTitle,
      cwd: HOME,
      permissionMode: "bypass",
    });
    if (existing) {
      store.db.run("UPDATE routines SET session_id = ?, updated_at = ? WHERE id = ?", [sess.id, now, def.id]);
    } else {
      store.db.run(
        `INSERT INTO routines (id, name, kind, enabled, session_id, schedule_json, state_json, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, '{}', ?, ?)`,
        [def.id, def.name, def.kind, sess.id, JSON.stringify(def.schedule), now, now],
      );
    }
  }
  return listRoutines();
}

export function listRoutines(): RoutineInfo[] {
  const rows = store.db.query("SELECT * FROM routines ORDER BY created_at ASC").all() as any[];
  return rows.map((r) => {
    const last = store.db.query("SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT 1").get(r.id);
    return rowToRoutine(r, last ? rowToRun(last) : null);
  });
}

export function getRoutine(id: string): RoutineInfo | null {
  const r = store.db.query("SELECT * FROM routines WHERE id = ?").get(id);
  if (!r) return null;
  const last = store.db.query("SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT 1").get(id);
  return rowToRoutine(r, last ? rowToRun(last) : null);
}

export function updateRoutine(id: string, patch: { enabled?: boolean; schedule?: Record<string, unknown>; state?: Record<string, unknown>; lastRunAt?: number; nextRunAt?: number | null }) {
  const sets: string[] = ["updated_at = ?"];
  const vals: any[] = [Date.now()];
  if (patch.enabled !== undefined) { sets.push("enabled = ?"); vals.push(patch.enabled ? 1 : 0); }
  if (patch.schedule !== undefined) { sets.push("schedule_json = ?"); vals.push(JSON.stringify(patch.schedule)); }
  if (patch.state !== undefined) { sets.push("state_json = ?"); vals.push(JSON.stringify(patch.state)); }
  if (patch.lastRunAt !== undefined) { sets.push("last_run_at = ?"); vals.push(patch.lastRunAt); }
  if (patch.nextRunAt !== undefined) { sets.push("next_run_at = ?"); vals.push(patch.nextRunAt); }
  vals.push(id);
  store.db.run(`UPDATE routines SET ${sets.join(", ")} WHERE id = ?`, vals);
}

export function listRoutineRuns(routineId: string, limit = 20): RoutineRunInfo[] {
  return (store.db.query("SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT ?").all(routineId, limit) as any[]).map(rowToRun);
}

export function insertRoutineRun(run: { id: string; routineId: string; trigger: RoutineRunInfo["trigger"]; inputSummary?: string }): RoutineRunInfo {
  const now = Date.now();
  store.db.run(
    "INSERT INTO routine_runs (id, routine_id, trigger, status, started_at, input_summary) VALUES (?, ?, ?, 'running', ?, ?)",
    [run.id, run.routineId, run.trigger, now, run.inputSummary ?? null],
  );
  return rowToRun(store.db.query("SELECT * FROM routine_runs WHERE id = ?").get(run.id));
}

export function finishRoutineRun(
  id: string,
  patch: {
    status: RoutineRunInfo["status"];
    skippedReason?: string | null;
    outputSummary?: string | null;
    stats?: Record<string, unknown>;
    usage?: { input: number; output: number; cacheRead: number; cost: number };
    error?: string | null;
  },
) {
  const row = store.db.query("SELECT started_at FROM routine_runs WHERE id = ?").get(id) as { started_at: number } | null;
  const now = Date.now();
  const durationMs = row ? Math.max(0, now - row.started_at) : 0;
  store.db.run(
    `UPDATE routine_runs SET status = ?, skipped_reason = ?, finished_at = ?, duration_ms = ?, output_summary = ?,
      stats_json = ?, usage_input = ?, usage_output = ?, usage_cache_read = ?, usage_cost = ?, error = ? WHERE id = ?`,
    [
      patch.status,
      patch.skippedReason ?? null,
      now,
      durationMs,
      patch.outputSummary ?? null,
      JSON.stringify(patch.stats ?? {}),
      patch.usage?.input ?? 0,
      patch.usage?.output ?? 0,
      patch.usage?.cacheRead ?? 0,
      patch.usage?.cost ?? 0,
      patch.error ?? null,
      id,
    ],
  );
  return rowToRun(store.db.query("SELECT * FROM routine_runs WHERE id = ?").get(id));
}
