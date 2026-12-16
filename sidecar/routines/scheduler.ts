// Background routine scheduler: ticks every 60s when memoryJournalBeta is enabled, plus manual trigger API.
import type { RoutineInfo, RoutineRunInfo } from "../../shared/protocol";
import * as store from "../db";
import { emit } from "../hub";
import { logger } from "../log";
import { logicalDate } from "../memory/dates";
import { runGovernanceRoutine } from "./governance";
import { runJournalRoutine } from "./journal";
import { isRoutineRunning } from "./runner";
import { ensureBuiltinRoutines, getRoutine, listRoutineRuns, listRoutines, updateRoutine } from "./store";

const log = logger("routines");
let timer: ReturnType<typeof setInterval> | undefined;

export function getRoutinesWithStatus(): RoutineInfo[] {
  ensureBuiltinRoutines();
  return listRoutines().map((r) => ({ ...r, running: isRoutineRunning(r.id) }));
}

export function getRoutineRuns(routineId: string, limit = 20): RoutineRunInfo[] {
  return listRoutineRuns(routineId, limit);
}

export function patchRoutine(id: string, patch: { enabled?: boolean; schedule?: Record<string, unknown> }): RoutineInfo {
  ensureBuiltinRoutines();
  updateRoutine(id, patch);
  emit({ type: "routines_updated" });
  const next = getRoutine(id);
  if (!next) throw new Error(`Routine "${id}" not found`);
  return { ...next, running: isRoutineRunning(next.id) };
}

export async function runRoutineNow(
  routineId: string,
  trigger: RoutineRunInfo["trigger"] = "manual",
  opts: { extraContext?: string } = {},
): Promise<RoutineRunInfo> {
  ensureBuiltinRoutines();
  const routine = getRoutine(routineId);
  if (!routine) throw new Error(`Routine "${routineId}" not found`);
  if (routine.kind === "journal") return runJournalRoutine(routine, trigger);
  if (routine.kind === "governance") return runGovernanceRoutine(routine, trigger, opts.extraContext);
  throw new Error(`Unsupported routine kind "${routine.kind}"`);
}

async function tick() {
  const s = store.getSettings();
  if (!s.memoryEnabled || !s.memoryJournalBeta) return;
  const routines = ensureBuiltinRoutines();
  const now = Date.now();
  const d = new Date(now);

  for (const r of routines) {
    if (!r.enabled || isRoutineRunning(r.id)) continue;
    if (r.kind === "journal") {
      const intervalMs = Math.max(1, s.memoryJournalIntervalHours) * 3_600_000;
      const last = r.lastRunAt ?? 0;
      const ld = logicalDate(now, s.memoryDayStartHour);
      const lastDayId = (r.state as any)?.lastDayId;
      const dayCrossed = !!lastDayId && lastDayId !== `journal/day/${ld.ymd}`;
      if (now - last >= intervalMs || dayCrossed) {
        void runJournalRoutine(r, "scheduled").catch((e) => log.warn("scheduled journal failed", { error: e }));
      }
    } else if (r.kind === "governance") {
      const last = r.lastRunAt ?? 0;
      const ranToday = last > 0 && new Date(last).toDateString() === d.toDateString();
      if (!ranToday && d.getHours() >= s.memoryGovernanceHour) {
        void runGovernanceRoutine(r, "scheduled").catch((e) => log.warn("scheduled governance failed", { error: e }));
      }
    }
  }
}

export function startRoutineScheduler() {
  if (timer) return;
  const s = store.getSettings();
  if (s.memoryEnabled && s.memoryJournalBeta) {
    try { ensureBuiltinRoutines(); } catch (e) { log.warn("ensureBuiltinRoutines deferred", { error: e }); }
  }
  timer = setInterval(() => void tick(), 60_000);
  timer.unref();
}

export function stopRoutineScheduler() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
