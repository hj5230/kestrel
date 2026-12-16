// Single polymorphic chat tool for creating, listing, updating, running, and deleting scheduled routines.
import { Type } from "typebox";
import type { PermissionMode, RoutineInfo } from "../../shared/protocol";
import { createRoutine, getRoutinesWithStatus, patchRoutine, removeRoutine, runRoutineNow } from "../routines/scheduler";
import { defineTool, text, type KestrelTool, type ToolContext } from "./types";

const ScheduleSchema = Type.Object({
  mode: Type.Union([
    Type.Literal("once"),
    Type.Literal("interval"),
    Type.Literal("daily"),
    Type.Literal("weekly"),
    Type.Literal("monthly"),
    Type.Literal("cron"),
  ]),
  inMinutes: Type.Optional(Type.Number({ description: "For once: fire N minutes from now" })),
  at: Type.Optional(Type.Union([Type.Number(), Type.String()], { description: "For once: local ISO datetime or epoch ms" })),
  everyMinutes: Type.Optional(Type.Number({ description: "For interval: repeat every N minutes (>=5)" })),
  hour: Type.Optional(Type.Number({ description: "Local hour 0-23 (daily/weekly/monthly)" })),
  minute: Type.Optional(Type.Number({ description: "Minute 0-59 (daily/weekly/monthly)" })),
  days: Type.Optional(Type.Array(Type.Number(), { description: "For weekly: days of week 0=Sun..6=Sat" })),
  day: Type.Optional(Type.Number({ description: "For monthly: day of month 1-31" })),
  expr: Type.Optional(Type.String({ description: "For cron: 5-field cron expression" })),
});

function formatRoutineLine(r: RoutineInfo): string {
  const sched = JSON.stringify(r.schedule);
  const next = r.nextRunAt ? new Date(r.nextRunAt).toLocaleString("sv-SE").slice(0, 16) : "none";
  const status = r.running ? "running" : r.enabled ? "enabled" : r.pausedReason ? `paused(${r.pausedReason})` : "disabled";
  const target = r.targetSessionId ? ` · delivers to session ${r.targetSessionId}` : "";
  const last = r.lastRun ? ` · last=${r.lastRun.status}` : "";
  return `- ${r.id} | ${r.name}${r.system ? " [system]" : ""} | ${status} | ${sched} | next=${next}${target}${last}`;
}

const result = (s: string, details: Record<string, unknown> = {}) => ({ content: text(s), details });

export function createScheduleTool(ctx: ToolContext): KestrelTool {
  return defineTool({
    name: "schedule",
    label: "Schedule",
    category: "meta",
    description:
      "Manage Kestrel scheduled tasks and reminders (list, create, update, delete, run). " +
      "Use deliverToCurrentSession=true for in-chat reminders so the result arrives in this conversation when idle; " +
      "leave it false for standalone recurring briefings/checks delivered to the Schedule inbox.",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("list"),
        Type.Literal("create"),
        Type.Literal("update"),
        Type.Literal("delete"),
        Type.Literal("run"),
      ]),
      id: Type.Optional(Type.String({ description: "Routine ID (for update/delete/run)" })),
      name: Type.Optional(Type.String({ description: "Short human-readable task name" })),
      prompt: Type.Optional(Type.String({ description: "Instructions executed on each run" })),
      schedule: Type.Optional(ScheduleSchema),
      notify: Type.Optional(Type.Boolean({ description: "Notify and mark unread on substantive output (default true)" })),
      deliverToCurrentSession: Type.Optional(Type.Boolean({ description: "Deliver result into the current chat session when idle" })),
      permissionMode: Type.Optional(Type.Union([Type.Literal("manual"), Type.Literal("auto")], { description: "manual = read-only background, auto = auto-reviewed (default)" })),
      enabled: Type.Optional(Type.Boolean()),
    }),
    async execute(_callId, params) {
      switch (params.action) {
        case "list": {
          const list = getRoutinesWithStatus();
          if (!list.length) return result("No scheduled tasks configured.");
          return result(list.map(formatRoutineLine).join("\n"), { count: list.length });
        }
        case "create": {
          if (!params.name || !params.prompt || !params.schedule) {
            throw new Error("create requires name, prompt, and schedule.");
          }
          const permissionMode: PermissionMode = params.permissionMode === "manual" ? "manual" : "auto";
          const created = createRoutine({
            name: params.name,
            prompt: params.prompt,
            schedule: params.schedule as any,
            notify: params.notify ?? true,
            cwd: ctx.cwd(),
            permissionMode,
            targetSessionId: params.deliverToCurrentSession ? ctx.sessionId : null,
            enabled: params.enabled ?? true,
          });
          return result(`Created schedule:\n${formatRoutineLine(created)}`, { id: created.id });
        }
        case "update": {
          if (!params.id) throw new Error("update requires id.");
          const patch: Record<string, unknown> = {};
          if (params.name !== undefined) patch.name = params.name;
          if (params.prompt !== undefined) patch.prompt = params.prompt;
          if (params.schedule !== undefined) patch.schedule = params.schedule;
          if (params.notify !== undefined) patch.notify = params.notify;
          if (params.enabled !== undefined) patch.enabled = params.enabled;
          if (params.permissionMode === "manual" || params.permissionMode === "auto") patch.permissionMode = params.permissionMode;
          const updated = patchRoutine(params.id, patch);
          return result(`Updated schedule:\n${formatRoutineLine(updated)}`, { id: updated.id });
        }
        case "delete": {
          if (!params.id) throw new Error("delete requires id.");
          removeRoutine(params.id);
          return result(`Deleted schedule ${params.id}.`, { id: params.id });
        }
        case "run": {
          if (!params.id) throw new Error("run requires id.");
          void runRoutineNow(params.id, "chat").catch(() => {});
          return result(`Triggered schedule ${params.id} in the background.`, { id: params.id });
        }
        default:
          throw new Error(`Unsupported schedule action "${String((params as any).action)}"`);
      }
    },
  });
}
