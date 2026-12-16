// RPC handlers for background routines (journal & governance).
import { getRoutineRuns, getRoutinesWithStatus, patchRoutine, runRoutineNow } from "../routines/scheduler";
import type { Handler } from "./types";

export const routineHandlers: Record<string, Handler> = {
  "routines.list": () => getRoutinesWithStatus(),
  "routines.runs": ({ id, limit }: { id: string; limit?: number }) => getRoutineRuns(id, limit ?? 20),
  "routines.runNow": async ({ id }: { id: string }) => {
    // Launch asynchronously so the RPC returns immediately and UI receives `routines_updated` progress.
    void runRoutineNow(id, "manual").catch(() => {});
    return true;
  },
  "routines.update": ({ id, patch }: { id: string; patch: { enabled?: boolean; schedule?: Record<string, unknown> } }) =>
    patchRoutine(id, patch),
};
