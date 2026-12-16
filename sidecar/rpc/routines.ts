// RPC handlers for unified Schedule routines (custom scheduled tasks + built-in memory routines).
import type { CreateRoutineInput, UpdateRoutinePatch } from "../../shared/protocol";
import { createRoutine, getRoutineRuns, getRoutinesWithStatus, markRead, patchRoutine, removeRoutine, runRoutineNow } from "../routines/scheduler";
import type { Handler } from "./types";

export const routineHandlers: Record<string, Handler> = {
  "routines.list": () => getRoutinesWithStatus(),
  "routines.runs": ({ id, limit }: { id: string; limit?: number }) => getRoutineRuns(id, limit ?? 20),
  "routines.create": (input: CreateRoutineInput) => createRoutine(input),
  "routines.update": ({ id, patch }: { id: string; patch: UpdateRoutinePatch }) => patchRoutine(id, patch),
  "routines.delete": ({ id }: { id: string }) => {
    removeRoutine(id);
    return true;
  },
  "routines.markRead": ({ id }: { id?: string } = {}) => {
    markRead(id);
    return true;
  },
  "routines.runNow": async ({ id }: { id: string }) => {
    // Launch asynchronously so the RPC returns immediately and UI receives `routines_updated` progress.
    void runRoutineNow(id, "manual").catch(() => {});
    return true;
  },
};
