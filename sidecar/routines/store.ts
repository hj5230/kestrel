// SQLite store for unified Schedule routines (built-in memory routines + user custom routines) and run history.
import type { CreateRoutineInput, PermissionMode, RoutineInfo, RoutineKind, RoutinePausedReason, RoutineRunInfo, RoutineSchedule, UpdateRoutinePatch } from "../../shared/protocol";
import * as store from "../db";
import { json } from "../db/connection";
import { HOME } from "../env";
import { createSession } from "../sessions";
import { computeNextRunAt, normalizeSchedule } from "./schedule";

const VALID_PERMS = new Set<PermissionMode>(["manual", "auto", "bypass"]);

const rowToRun = (r: any): RoutineRunInfo => ({
  id: r.id,
  routineId: r.routine_id,
  sessionId: r.session_id ?? null,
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
  unread: !!r.unread,
});

function safeSchedule(raw: unknown, kind: string): RoutineSchedule {
  try {
    return normalizeSchedule(raw);
  } catch {
    return kind === "governance" ? { mode: "daily", hour: 4, minute: 0 } : { mode: "interval", everyMinutes: 240 };
  }
}

const rowToRoutine = (r: any, lastRun?: RoutineRunInfo | null): RoutineInfo => {
  const kind = (r.kind || "custom") as RoutineKind;
  const schedule = safeSchedule(json(r.schedule_json, {}), kind);
  return {
    id: r.id,
    name: r.name,
    kind,
    system: !!r.system || kind === "journal" || kind === "governance",
    enabled: !!r.enabled,
    sessionId: r.session_id,
    targetSessionId: r.target_session_id ?? null,
    prompt: r.prompt ?? "",
    cwd: r.cwd ?? "",
    model: r.model ?? "",
    permissionMode: VALID_PERMS.has(r.permission_mode) ? r.permission_mode : "auto",
    notify: r.notify === undefined || r.notify === null ? kind === "custom" : !!r.notify,
    schedule,
    state: json(r.state_json, {}),
    consecutiveFailures: r.consecutive_failures ?? 0,
    pausedReason: (r.paused_reason ?? null) as RoutinePausedReason | null,
    unread: !!r.unread,
    lastRunAt: r.last_run_at ?? null,
    nextRunAt: r.next_run_at ?? null,
    lastRun: lastRun ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
};

export const BUILTIN_ROUTINES: { id: string; name: string; kind: RoutineKind; sessionTitle: string; defaultSchedule: () => RoutineSchedule }[] = [
  {
    id: "memory-journal",
    name: "Memory Journal (Day / Week / Month)",
    kind: "journal",
    sessionTitle: "[Routine] Memory Journal",
    defaultSchedule: () => ({ mode: "interval", everyMinutes: Math.max(1, store.getSettings().memoryJournalIntervalHours || 4) * 60 }),
  },
  {
    id: "memory-governance",
    name: "Memory Governance",
    kind: "governance",
    sessionTitle: "[Routine] Memory Governance",
    defaultSchedule: () => ({ mode: "daily", hour: store.getSettings().memoryGovernanceHour ?? 4, minute: 0 }),
  },
];

export function ensureBuiltinRoutines(): RoutineInfo[] {
  const now = Date.now();
  for (const def of BUILTIN_ROUTINES) {
    const existing = store.db.query("SELECT * FROM routines WHERE id = ?").get(def.id) as any;
    if (existing && store.getSession(existing.session_id)) {
      if (!existing.next_run_at && existing.enabled) {
        const sched = safeSchedule(json(existing.schedule_json, {}), def.kind);
        store.db.run("UPDATE routines SET next_run_at = ? WHERE id = ?", [computeNextRunAt(sched, existing.last_run_at ?? now), def.id]);
      }
      continue;
    }
    const sess = createSession({ kind: "routine", title: def.sessionTitle, cwd: HOME, permissionMode: "bypass" });
    if (existing) {
      store.db.run("UPDATE routines SET session_id = ?, system = 1, updated_at = ? WHERE id = ?", [sess.id, now, def.id]);
    } else {
      const sched = def.defaultSchedule();
      const nextAt = computeNextRunAt(sched, now);
      store.db.run(
        `INSERT INTO routines (id, name, kind, system, enabled, session_id, permission_mode, notify, schedule_json, state_json, next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, 1, 1, ?, 'bypass', 0, ?, '{}', ?, ?, ?)`,
        [def.id, def.name, def.kind, sess.id, JSON.stringify(sched), nextAt, now, now],
      );
    }
  }
  return listRoutines();
}

export function listRoutines(): RoutineInfo[] {
  const rows = store.db.query("SELECT * FROM routines ORDER BY system ASC, created_at DESC").all() as any[];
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

export function createCustomRoutine(input: CreateRoutineInput): RoutineInfo {
  const name = input.name.trim().slice(0, 120);
  const prompt = input.prompt.trim().slice(0, 8000);
  if (!name) throw new Error("Schedule name is required.");
  if (!prompt) throw new Error("Schedule prompt is required.");
  const schedule = normalizeSchedule(input.schedule);
  const permissionMode: PermissionMode = input.permissionMode && VALID_PERMS.has(input.permissionMode) ? input.permissionMode : "auto";
  const cwd = (input.cwd ?? "").trim();
  const model = (input.model ?? "").trim();
  const notify = input.notify ?? true;
  const enabled = input.enabled ?? true;
  const targetSessionId = input.targetSessionId?.trim() || null;
  if (targetSessionId && !store.getSession(targetSessionId)) throw new Error("Target session does not exist.");

  const now = Date.now();
  const id = `rt_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const sessionCwd = cwd || store.getSettings().defaultCwd || HOME;
  const sess = createSession({ kind: "routine", title: `[Schedule] ${name}`, cwd: sessionCwd, permissionMode });
  const nextRunAt = enabled ? computeNextRunAt(schedule, now) : null;

  store.db.run(
    `INSERT INTO routines (
      id, name, kind, system, enabled, session_id, target_session_id, prompt, cwd, model,
      permission_mode, notify, schedule_json, state_json, consecutive_failures, paused_reason,
      unread, next_run_at, created_at, updated_at
    ) VALUES (?, ?, 'custom', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 0, NULL, 0, ?, ?, ?)`,
    [id, name, enabled ? 1 : 0, sess.id, targetSessionId, prompt, cwd, model, permissionMode, notify ? 1 : 0, JSON.stringify(schedule), nextRunAt, now, now],
  );
  return getRoutine(id)!;
}

export interface InternalRoutinePatch extends UpdateRoutinePatch {
  state?: Record<string, unknown>;
  lastRunAt?: number;
  nextRunAt?: number | null;
  consecutiveFailures?: number;
  pausedReason?: RoutinePausedReason | null;
  unread?: boolean;
}

export function updateRoutine(id: string, patch: InternalRoutinePatch): RoutineInfo {
  const cur = getRoutine(id);
  if (!cur) throw new Error(`Routine "${id}" not found`);
  const sets: string[] = ["updated_at = ?"];
  const vals: any[] = [Date.now()];

  let nextSchedule = cur.schedule;
  let scheduleChanged = false;
  const setCol = (col: string, val: any) => { sets.push(`${col} = ?`); vals.push(val); };

  if (patch.name !== undefined) {
    const name = patch.name.trim().slice(0, 120);
    if (!name) throw new Error("Schedule name cannot be empty.");
    setCol("name", name);
    if (!cur.system) store.updateSession(cur.sessionId, { title: `[Schedule] ${name}` });
  }
  if (patch.prompt !== undefined && !cur.system) {
    const prompt = patch.prompt.trim().slice(0, 8000);
    if (!prompt) throw new Error("Schedule prompt cannot be empty.");
    setCol("prompt", prompt);
  }
  if (patch.cwd !== undefined && !cur.system) setCol("cwd", patch.cwd.trim());
  if (patch.model !== undefined) setCol("model", patch.model.trim());
  if (patch.permissionMode !== undefined && !cur.system) {
    if (!VALID_PERMS.has(patch.permissionMode)) throw new Error(`Unsupported permission mode "${patch.permissionMode}"`);
    setCol("permission_mode", patch.permissionMode);
  }
  if (patch.notify !== undefined) setCol("notify", patch.notify ? 1 : 0);
  if (patch.targetSessionId !== undefined && !cur.system) {
    const tid = patch.targetSessionId?.trim() || null;
    if (tid && !store.getSession(tid)) throw new Error("Target session does not exist.");
    setCol("target_session_id", tid);
  }
  if (patch.schedule !== undefined) {
    nextSchedule = normalizeSchedule(patch.schedule);
    scheduleChanged = true;
    setCol("schedule_json", JSON.stringify(nextSchedule));
  }
  const nextEnabled = patch.enabled !== undefined ? patch.enabled : cur.enabled;
  if (patch.enabled !== undefined) {
    setCol("enabled", patch.enabled ? 1 : 0);
    if (patch.enabled && !cur.enabled) {
      if (patch.consecutiveFailures === undefined) sets.push("consecutive_failures = 0");
      if (patch.pausedReason === undefined) sets.push("paused_reason = NULL");
    }
  }
  if (patch.state !== undefined) setCol("state_json", JSON.stringify(patch.state));
  if (patch.lastRunAt !== undefined) setCol("last_run_at", patch.lastRunAt);
  if (patch.consecutiveFailures !== undefined) setCol("consecutive_failures", patch.consecutiveFailures);
  if (patch.pausedReason !== undefined) setCol("paused_reason", patch.pausedReason);
  if (patch.unread !== undefined) setCol("unread", patch.unread ? 1 : 0);

  if (patch.nextRunAt !== undefined) setCol("next_run_at", patch.nextRunAt);
  else if (scheduleChanged || (patch.enabled !== undefined && patch.enabled !== cur.enabled)) {
    setCol("next_run_at", nextEnabled ? computeNextRunAt(nextSchedule, Date.now()) : null);
  }

  vals.push(id);
  store.db.run(`UPDATE routines SET ${sets.join(", ")} WHERE id = ?`, vals);
  return getRoutine(id)!;
}

export function deleteRoutine(id: string): void {
  const cur = getRoutine(id);
  if (!cur) return;
  if (cur.system) throw new Error("System built-in routines cannot be deleted.");
  store.db.run("DELETE FROM routines WHERE id = ?", [id]);
  if (cur.sessionId) store.deleteSession(cur.sessionId);
}

export function markRoutineRead(id?: string): void {
  if (id) {
    store.db.run("UPDATE routines SET unread = 0 WHERE id = ?", [id]);
    store.db.run("UPDATE routine_runs SET unread = 0 WHERE routine_id = ?", [id]);
  } else {
    store.db.run("UPDATE routines SET unread = 0 WHERE unread = 1");
    store.db.run("UPDATE routine_runs SET unread = 0 WHERE unread = 1");
  }
}

export function listRoutineRuns(routineId: string, limit = 20): RoutineRunInfo[] {
  return (store.db.query("SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT ?").all(routineId, limit) as any[]).map(rowToRun);
}

export function insertRoutineRun(run: { id: string; routineId: string; sessionId: string; trigger: RoutineRunInfo["trigger"]; inputSummary?: string }): RoutineRunInfo {
  const now = Date.now();
  store.db.run(
    "INSERT INTO routine_runs (id, routine_id, session_id, trigger, status, started_at, input_summary) VALUES (?, ?, ?, ?, 'running', ?, ?)",
    [run.id, run.routineId, run.sessionId, run.trigger, now, run.inputSummary ?? null],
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
    unread?: boolean;
  },
) {
  const row = store.db.query("SELECT started_at FROM routine_runs WHERE id = ?").get(id) as { started_at: number } | null;
  const now = Date.now();
  const durationMs = row ? Math.max(0, now - row.started_at) : 0;
  store.db.run(
    `UPDATE routine_runs SET status = ?, skipped_reason = ?, finished_at = ?, duration_ms = ?, output_summary = ?,
      stats_json = ?, usage_input = ?, usage_output = ?, usage_cache_read = ?, usage_cost = ?, error = ?, unread = ? WHERE id = ?`,
    [
      patch.status, patch.skippedReason ?? null, now, durationMs, patch.outputSummary ?? null,
      JSON.stringify(patch.stats ?? {}), patch.usage?.input ?? 0, patch.usage?.output ?? 0,
      patch.usage?.cacheRead ?? 0, patch.usage?.cost ?? 0, patch.error ?? null, patch.unread ? 1 : 0, id,
    ],
  );
  return rowToRun(store.db.query("SELECT * FROM routine_runs WHERE id = ?").get(id));
}
