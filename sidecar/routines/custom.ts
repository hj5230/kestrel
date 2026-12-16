// Executor for user-defined custom scheduled routines (standalone or chat-bound reminders).
import type { RoutineInfo, RoutineRunInfo } from "../../shared/protocol";
import { executeRoutineInSession } from "./runner";

export async function runCustomRoutine(routine: RoutineInfo, trigger: RoutineRunInfo["trigger"]): Promise<RoutineRunInfo> {
  const localNow = new Date().toLocaleString("sv-SE").slice(0, 16);
  const prevSummary = !routine.targetSessionId && routine.lastRun?.status === "succeeded" && routine.lastRun.outputSummary
    ? `\n\n[Previous run summary (${new Date(routine.lastRun.startedAt).toLocaleString("sv-SE").slice(0, 16)})]\n${routine.lastRun.outputSummary.slice(0, 320)}`
    : "";

  const header = routine.targetSessionId
    ? `[Scheduled reminder · "${routine.name}" · ${localNow}]`
    : `[Scheduled task · "${routine.name}" · ${localNow}]`;

  const prompt = `${header}\n\n${routine.prompt}${prevSummary}`;
  return executeRoutineInSession({
    routine,
    trigger,
    prompt,
    inputSummary: routine.prompt.slice(0, 140),
  });
}
