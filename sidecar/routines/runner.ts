// Shared execution harness for running a routine inside its hidden `kind = 'routine'` session with a fresh context boundary.
import type { RoutineInfo, RoutineRunInfo } from "../../shared/protocol";
import { getRunner } from "../agent/runner";
import * as store from "../db";
import { emit } from "../hub";
import { logger } from "../log";
import { defaultModel } from "../sessions";
import { finishRoutineRun, insertRoutineRun, updateRoutine } from "./store";

const log = logger("routines");
const activeRuns = new Set<string>();

export const isRoutineRunning = (routineId: string) => activeRuns.has(routineId);

function resolveRoutineModel(): { providerId: string; modelId: string } {
  const s = store.getSettings();
  if (s.memoryRoutineModel.includes("::")) {
    const [providerId, modelId] = s.memoryRoutineModel.split("::", 2);
    if (providerId && modelId && store.getModel(providerId, modelId)) return { providerId, modelId };
  }
  return defaultModel();
}

export async function executeRoutineInSession(opts: {
  routine: RoutineInfo;
  trigger: RoutineRunInfo["trigger"];
  prompt: string;
  inputSummary: string;
  onSuccess?: () => void;
}): Promise<RoutineRunInfo> {
  const { routine, trigger, prompt, inputSummary, onSuccess } = opts;
  if (activeRuns.has(routine.id)) {
    throw new Error(`Routine "${routine.id}" is already running.`);
  }
  const model = resolveRoutineModel();
  if (!model.providerId || !model.modelId) {
    throw new Error("No model configured for memory routines.");
  }

  activeRuns.add(routine.id);
  const runId = `run_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  insertRoutineRun({ id: runId, routineId: routine.id, trigger, inputSummary });
  emit({ type: "routines_updated" });

  const startedAt = Date.now();
  try {
    store.updateSession(routine.sessionId, { providerId: model.providerId, modelId: model.modelId, permissionMode: "bypass" });
    const runner = getRunner(routine.sessionId);
    if (runner.busy) throw new Error("Routine session is currently busy.");

    // Fresh context boundary per run: archive prior history behind a static compaction marker while preserving full transcript.
    const existingMsgs = store.loadMessages(routine.sessionId);
    const lastCut = runner.compaction?.cutSeq ?? 0;
    if (existingMsgs.length > lastCut) {
      store.addCompaction(
        routine.sessionId,
        existingMsgs.length,
        "Previous routine runs are archived in this session's history. Authoritative state lives in ~/.kestrel/memory/.",
        0,
        true,
      );
      runner.reloadFromDb();
    }

    const beforeSeq = existingMsgs.length;
    runner.routineContext = { callerTag: `routine:${routine.kind}`, allowJournalWrite: true };
    try {
      await runner.sendAndWait(prompt);
    } finally {
      runner.routineContext = null;
    }

    const newMsgs = store.loadMessages(routine.sessionId).filter((m) => m.seq >= beforeSeq);
    let usageInput = 0, usageOutput = 0, usageCacheRead = 0, usageCost = 0;
    let writes = 0, deletes = 0;
    let finalText = "";
    let runError: string | null = null;
    for (const { message: m } of newMsgs) {
      if (m.role !== "assistant") continue;
      if (m.usage) {
        usageInput += m.usage.input ?? 0;
        usageOutput += m.usage.output ?? 0;
        usageCacheRead += m.usage.cacheRead ?? 0;
        usageCost += m.usage.cost?.total ?? 0;
      }
      if ((m as any).stopReason === "error") runError = (m as any).errorMessage ?? "Model error";
      for (const b of m.content) {
        if (b.type === "text" && b.text.trim()) finalText = b.text.trim();
        else if (b.type === "toolCall") {
          if (b.name === "memory_write") writes++;
          else if (b.name === "memory_delete") deletes++;
        }
      }
    }

    if (runError) {
      const done = finishRoutineRun(runId, {
        status: "failed",
        outputSummary: finalText.slice(0, 600),
        stats: { writes, deletes },
        usage: { input: usageInput, output: usageOutput, cacheRead: usageCacheRead, cost: usageCost },
        error: runError,
      });
      store.recordMemoryEvent("routine_run", { routineId: routine.id, trigger, status: "failed", error: runError, writes, deletes, cost: usageCost }, { durationMs: Date.now() - startedAt });
      return done;
    }

    onSuccess?.();
    updateRoutine(routine.id, { lastRunAt: Date.now() });
    const done = finishRoutineRun(runId, {
      status: "succeeded",
      outputSummary: finalText.slice(0, 800),
      stats: { writes, deletes },
      usage: { input: usageInput, output: usageOutput, cacheRead: usageCacheRead, cost: usageCost },
    });
    store.recordMemoryEvent(
      "routine_run",
      { routineId: routine.id, trigger, status: "succeeded", writes, deletes, cost: Number(usageCost.toFixed(6)), inputSummary },
      { durationMs: Date.now() - startedAt },
    );
    log.info("routine succeeded", { routineId: routine.id, trigger, writes, deletes, ms: Date.now() - startedAt });
    return done;
  } catch (e: any) {
    const err = e?.message ?? String(e);
    const done = finishRoutineRun(runId, { status: "failed", error: err });
    store.recordMemoryEvent("routine_run", { routineId: routine.id, trigger, status: "failed", error: err }, { durationMs: Date.now() - startedAt });
    log.warn("routine failed", { routineId: routine.id, trigger, error: err });
    return done;
  } finally {
    activeRuns.delete(routine.id);
    emit({ type: "routines_updated" });
  }
}
