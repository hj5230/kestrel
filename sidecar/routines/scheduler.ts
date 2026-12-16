// Unified Schedule engine: runs custom scheduled routines and built-in memory routines on a 30s tick.
import type { CreateRoutineInput, RoutineInfo, RoutineRunInfo, UpdateRoutinePatch } from "../../shared/protocol";
import { getRunner } from "../agent/runner";
import * as store from "../db";
import { emit } from "../hub";
import { logger } from "../log";
import { logicalDate } from "../memory/dates";
import { runCustomRoutine } from "./custom";
import { runGovernanceRoutine } from "./governance";
import { runJournalRoutine } from "./journal";
import { isRoutineRunning } from "./runner";
import { computeNextRunAt, evaluateDue } from "./schedule";
import { createCustomRoutine, deleteRoutine, ensureBuiltinRoutines, getRoutine, listRoutineRuns, listRoutines, markRoutineRead, updateRoutine } from "./store";

const log = logger("routines");
const BUILTIN_IDS = new Set(["memory-journal", "memory-governance"]);
let timer: ReturnType<typeof setInterval> | undefined;

export function getRoutinesWithStatus(): RoutineInfo[] {
  const s = store.getSettings();
  if (s.memoryEnabled && s.memoryJournalBeta) ensureBuiltinRoutines();
  return listRoutines().map((r) => ({ ...r, running: isRoutineRunning(r.id) }));
}

export function getRoutineRuns(routineId: string, limit = 20): RoutineRunInfo[] {
  return listRoutineRuns(routineId, limit);
}

export function createRoutine(input: CreateRoutineInput): RoutineInfo {
  const created = createCustomRoutine(input);
  emit({ type: "routines_updated" });
  return { ...created, running: false };
}

export function patchRoutine(id: string, patch: UpdateRoutinePatch): RoutineInfo {
  if (BUILTIN_IDS.has(id)) ensureBuiltinRoutines();
  const next = updateRoutine(id, patch);
  emit({ type: "routines_updated" });
  return { ...next, running: isRoutineRunning(next.id) };
}

export function removeRoutine(id: string): void {
  if (isRoutineRunning(id)) throw new Error("Cannot delete a routine while it is running.");
  deleteRoutine(id);
  emit({ type: "routines_updated" });
}

export function markRead(id?: string): void {
  markRoutineRead(id);
  emit({ type: "routines_updated" });
}

export async function runRoutineNow(
  routineId: string,
  trigger: RoutineRunInfo["trigger"] = "manual",
  opts: { extraContext?: string } = {},
): Promise<RoutineRunInfo> {
  const s = store.getSettings();
  if (BUILTIN_IDS.has(routineId) || (s.memoryEnabled && s.memoryJournalBeta)) ensureBuiltinRoutines();
  const routine = getRoutine(routineId);
  if (!routine) throw new Error(`Routine "${routineId}" not found`);
  if (routine.kind === "journal") return runJournalRoutine(routine, trigger);
  if (routine.kind === "governance") return runGovernanceRoutine(routine, trigger, opts.extraContext);
  return runCustomRoutine(routine, trigger);
}

async function tick() {
  const s = store.getSettings();
  const memoryActive = s.memoryEnabled && s.memoryJournalBeta;
  if (memoryActive) ensureBuiltinRoutines();
  const routines = listRoutines();
  const now = Date.now();

  for (const r of routines) {
    if (!r.enabled || isRoutineRunning(r.id)) continue;
    if (r.system && !memoryActive) continue;

    // Built-in journal also fires early when crossing the configured logical day boundary (e.g. 04:00).
    let due = evaluateDue(r, now);
    if (due === "wait" && r.kind === "journal") {
      const ld = logicalDate(now, s.memoryDayStartHour);
      const lastDayId = (r.state as any)?.lastDayId;
      if (lastDayId && lastDayId !== `journal/day/${ld.ymd}`) due = "fire";
    }

    if (due === "wait") continue;
    if (due === "expire_once") {
      updateRoutine(r.id, { enabled: false, nextRunAt: null, pausedReason: "missed_once" });
      emit({ type: "routines_updated" });
      continue;
    }
    if (due === "skip_and_advance") {
      updateRoutine(r.id, { nextRunAt: computeNextRunAt(r.schedule, now) });
      emit({ type: "routines_updated" });
      continue;
    }

    // Chat-bound reminders wait until the target conversation is idle (never interrupt mid-reply).
    if (r.targetSessionId) {
      if (!store.getSession(r.targetSessionId)) {
        updateRoutine(r.id, { enabled: false, nextRunAt: null, pausedReason: "target_session_deleted", unread: true });
        emit({ type: "routines_updated" });
        continue;
      }
      if (getRunner(r.targetSessionId).busy) continue;
    }

    // Advance nextRunAt before firing so the next tick never double-triggers a long run.
    updateRoutine(r.id, { nextRunAt: r.schedule.mode === "once" ? null : computeNextRunAt(r.schedule, now) });

    const job =
      r.kind === "journal"
        ? runJournalRoutine(r, "scheduled")
        : r.kind === "governance"
          ? runGovernanceRoutine(r, "scheduled")
          : runCustomRoutine(r, "scheduled");
    void job.catch((e) => log.warn("scheduled routine failed", { routineId: r.id, error: e }));
  }
}

export function startRoutineScheduler() {
  if (timer) return;
  const s = store.getSettings();
  if (s.memoryEnabled && s.memoryJournalBeta) {
    try { ensureBuiltinRoutines(); } catch (e) { log.warn("ensureBuiltinRoutines deferred", { error: e }); }
  }
  timer = setInterval(() => void tick(), 30_000);
  timer.unref();
}

export function stopRoutineScheduler() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
