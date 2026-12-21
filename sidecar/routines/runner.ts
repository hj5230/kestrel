// Unified execution harness for built-in memory routines and custom scheduled tasks.
import type { RoutineInfo, RoutineRunInfo } from "../../shared/protocol";
import { getRunner } from "../agent/runner";
import * as store from "../db";
import { HOME } from "../env";
import { emit } from "../hub";
import { logger } from "../log";
import { defaultModel, isModelUsable } from "../sessions";
import { computeNextRunAt } from "./schedule";
import { finishRoutineRun, insertRoutineRun, updateRoutine } from "./store";

const log = logger("routines");
const activeRuns = new Set<string>();
const MAX_CONSECUTIVE_FAILURES = 3;
const DEFAULT_RUN_TIMEOUT_MS = 15 * 60_000;

export const isRoutineRunning = (routineId: string) => activeRuns.has(routineId);

export function isNoopOutput(text: string): boolean {
  const t = text.trim();
  return !t || /^\[?NOOP\]?\.?$/i.test(t) || /^NO_REPLY\.?$/i.test(t);
}

function resolveRoutineModel(routine: RoutineInfo): { providerId: string; modelId: string } {
  const s = store.getSettings();
  const candidates = [routine.model, routine.system ? s.memoryRoutineModel : ""];
  for (const raw of candidates) {
    if (raw && raw.includes("::")) {
      const [providerId, modelId] = raw.split("::", 2);
      if (providerId && modelId && isModelUsable(providerId, modelId)) return { providerId, modelId };
    }
  }
  return defaultModel();
}

export async function executeRoutineInSession(opts: {
  routine: RoutineInfo;
  trigger: RoutineRunInfo["trigger"];
  prompt: string;
  inputSummary: string;
  onSuccess?: () => void;
  timeoutMs?: number;
}): Promise<RoutineRunInfo> {
  const { routine, trigger, prompt, inputSummary, onSuccess } = opts;
  if (activeRuns.has(routine.id)) throw new Error(`Routine "${routine.id}" is already running.`);

  // Verify target session still exists if this is a chat-bound scheduled reminder.
  const useTarget = !!routine.targetSessionId;
  const execSessionId = routine.targetSessionId || routine.sessionId;
  if (useTarget && !store.getSession(execSessionId)) {
    updateRoutine(routine.id, { enabled: false, nextRunAt: null, pausedReason: "target_session_deleted", unread: true });
    emit({ type: "routines_updated" });
    throw new Error("Target chat session was deleted; schedule has been paused.");
  }

  const model = resolveRoutineModel(routine);
  if (!model.providerId || !model.modelId) throw new Error("No model configured for scheduled tasks.");

  activeRuns.add(routine.id);
  const runId = `run_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  insertRoutineRun({ id: runId, routineId: routine.id, sessionId: execSessionId, trigger, inputSummary });
  emit({ type: "routines_updated" });

  const startedAt = Date.now();
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const finalizeFailure = (errMsg: string, finalText = "", stats: Record<string, unknown> = {}, usage = { input: 0, output: 0, cacheRead: 0, cost: 0 }) => {
    const failures = routine.consecutiveFailures + 1;
    const autoPaused = failures >= MAX_CONSECUTIVE_FAILURES;
    const now = Date.now();
    const nextRunAt = autoPaused || routine.schedule.mode === "once" ? null : computeNextRunAt(routine.schedule, now);
    updateRoutine(routine.id, {
      lastRunAt: now,
      nextRunAt,
      consecutiveFailures: failures,
      ...(autoPaused ? { enabled: false, pausedReason: "consecutive_failures" as const } : routine.schedule.mode === "once" ? { enabled: false, pausedReason: "completed_once" as const } : {}),
      unread: true,
    });
    const done = finishRoutineRun(runId, {
      status: "failed",
      outputSummary: finalText.slice(0, 600) || null,
      stats,
      usage,
      error: autoPaused ? `${errMsg} (auto-paused after ${failures} consecutive failures)` : errMsg,
      unread: true,
    });
    if (routine.system) {
      store.recordMemoryEvent("routine_run", { routineId: routine.id, trigger, status: "failed", error: errMsg, ...stats, cost: usage.cost }, { durationMs: now - startedAt });
    }
    emit({ type: "routine_notified", routineId: routine.id, title: routine.name, summary: done.error ?? errMsg, ok: false, sessionId: execSessionId });
    log.warn("routine failed", { routineId: routine.id, trigger, failures, autoPaused, error: errMsg });
    return done;
  };

  try {
    if (!useTarget) {
      const cwd = routine.cwd || store.getSettings().defaultCwd || HOME;
      store.updateSession(execSessionId, {
        providerId: model.providerId,
        modelId: model.modelId,
        cwd,
        permissionMode: routine.system ? "bypass" : routine.permissionMode,
      });
    }
    const runner = getRunner(execSessionId);
    if (runner.busy) throw new Error("Target session is currently busy.");

    // Dedicated routine sessions start each run with a fresh compaction boundary while keeping full history archived.
    const existingMsgs = store.loadMessages(execSessionId);
    if (!useTarget) {
      const lastCut = runner.compaction?.cutSeq ?? 0;
      if (existingMsgs.length > lastCut) {
        const summary = routine.system
          ? "Previous routine runs are archived in this session's history. Authoritative state lives in ~/.kestrel/memory/."
          : "Previous scheduled runs are archived in this session's history.";
        store.addCompaction(execSessionId, existingMsgs.length, summary, 0, true);
        runner.reloadFromDb();
      }
    }

    const beforeSeq = existingMsgs.length;
    const timeoutMs = opts.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      runner.abort();
    }, timeoutMs);
    timeoutHandle.unref?.();

    runner.routineContext = {
      callerTag: `routine:${routine.kind}`,
      allowJournalWrite: routine.system,
      unattended: true,
      profile: routine.system ? "routine" : "scheduled",
    };
    try {
      await runner.sendAndWait(prompt);
    } finally {
      runner.routineContext = null;
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }

    const newMsgs = store.loadMessages(execSessionId).filter((m) => m.seq >= beforeSeq);
    let usageInput = 0, usageOutput = 0, usageCacheRead = 0, usageCost = 0;
    let writes = 0, deletes = 0, toolCalls = 0;
    let finalText = "";
    let runError: string | null = timedOut ? `Timed out after ${Math.round(timeoutMs / 60_000)} minutes.` : null;

    for (const { message: m } of newMsgs) {
      if (m.role !== "assistant") continue;
      if (m.usage) {
        usageInput += m.usage.input ?? 0;
        usageOutput += m.usage.output ?? 0;
        usageCacheRead += m.usage.cacheRead ?? 0;
        usageCost += m.usage.cost?.total ?? 0;
      }
      if (!runError && (m as any).stopReason === "error") runError = (m as any).errorMessage ?? "Model error";
      for (const b of m.content) {
        if (b.type === "text" && b.text.trim()) finalText = b.text.trim();
        else if (b.type === "toolCall") {
          toolCalls++;
          if (b.name === "memory_write") writes++;
          else if (b.name === "memory_delete") deletes++;
        }
      }
    }

    const usage = { input: usageInput, output: usageOutput, cacheRead: usageCacheRead, cost: usageCost };
    const stats = routine.system ? { writes, deletes } : { toolCalls };
    if (runError) return finalizeFailure(runError, finalText, stats, usage);

    const now = Date.now();
    const isOnce = routine.schedule.mode === "once";
    const nextRunAt = isOnce ? null : computeNextRunAt(routine.schedule, now);
    const noop = !routine.system && isNoopOutput(finalText);

    onSuccess?.();
    const shouldMarkUnread = !noop && routine.notify;
    updateRoutine(routine.id, {
      lastRunAt: now,
      nextRunAt,
      consecutiveFailures: 0,
      pausedReason: isOnce ? "completed_once" : null,
      ...(isOnce ? { enabled: false } : {}),
      ...(shouldMarkUnread ? { unread: true } : {}),
    });

    const done = finishRoutineRun(runId, {
      status: noop ? "skipped" : "succeeded",
      skippedReason: noop ? "no_action" : null,
      outputSummary: noop ? null : finalText.slice(0, 800),
      stats,
      usage,
      unread: shouldMarkUnread,
    });

    if (routine.system) {
      store.recordMemoryEvent(
        "routine_run",
        { routineId: routine.id, trigger, status: "succeeded", writes, deletes, cost: Number(usageCost.toFixed(6)), inputSummary },
        { durationMs: now - startedAt },
      );
    }
    if (shouldMarkUnread && !useTarget) {
      emit({ type: "routine_notified", routineId: routine.id, title: routine.name, summary: finalText.slice(0, 180), ok: true, sessionId: execSessionId });
    }
    log.info("routine finished", { routineId: routine.id, trigger, status: done.status, toolCalls, ms: now - startedAt });
    return done;
  } catch (e: any) {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    return finalizeFailure(e?.message ?? String(e));
  } finally {
    activeRuns.delete(routine.id);
    emit({ type: "routines_updated" });
  }
}
