// Unit tests for Schedule parser/catch-up engine, custom routine CRUD, orphan cleanup, unattended guard, and schedule tool.
import { describe, expect, test } from "bun:test";
import * as store from "../db";
import { toolsFor } from "../agent/capabilities";
import { beforeToolCall } from "../agent/gate";
import { getRunner } from "../agent/runner";
import { createScheduleTool } from "../tools/schedule";
import { useMemoryFixture, session } from "../testing/memory-fixture";
import { isNoopOutput } from "./runner";
import { computeNextRunAt, evaluateDue, normalizeSchedule, parseCron, validateCron } from "./schedule";
import { createRoutine, getRoutinesWithStatus, markRead, patchRoutine, removeRoutine, runRoutineNow } from "./scheduler";
import { ensureBuiltinRoutines, getRoutine, listRoutineRuns } from "./store";

useMemoryFixture();

describe("schedule parser and catch-up rules", () => {
  test("migrates legacy intervalHours/dailyHour and validates all 6 modes", () => {
    expect(normalizeSchedule({ intervalHours: 4 })).toEqual({ mode: "interval", everyMinutes: 240 });
    expect(normalizeSchedule({ dailyHour: 4 })).toEqual({ mode: "daily", hour: 4, minute: 0 });
    expect(normalizeSchedule({ mode: "interval", everyMinutes: 2 })).toEqual({ mode: "interval", everyMinutes: 5 });
    expect(normalizeSchedule({ mode: "weekly", days: [5, 1, 1], hour: 8, minute: 30 })).toEqual({ mode: "weekly", days: [1, 5], hour: 8, minute: 30 });
    expect(normalizeSchedule({ mode: "monthly", day: 31, hour: 10, minute: 0 })).toEqual({ mode: "monthly", day: 31, hour: 10, minute: 0 });
    const now = Date.now();
    const rel = normalizeSchedule({ mode: "once", inMinutes: 30 });
    expect(rel.mode).toBe("once");
    if (rel.mode === "once") expect(rel.at - now).toBeGreaterThan(29 * 60_000);
    expect(validateCron("0 9 * * 1-5")).toBeNull();
    expect(validateCron("99 * * * *")).not.toBeNull();
    expect(parseCron("*/15 9-17 * * 7").dows.has(0)).toBe(true);
  });

  test("computeNextRunAt handles daily, weekly, monthly month-end clamping, once, and cron", () => {
    const base = new Date(2026, 0, 31, 10, 0, 0).getTime(); // Jan 31, 2026 10:00
    const nextDaily = new Date(computeNextRunAt({ mode: "daily", hour: 9, minute: 30 }, base)!);
    expect(nextDaily.getDate()).toBe(1);
    expect(nextDaily.getMonth()).toBe(1); // Feb 1

    // Monthly day 31 after Jan 31 10:00 -> clamps to Feb 28 2026
    const nextMonthly = new Date(computeNextRunAt({ mode: "monthly", day: 31, hour: 9, minute: 0 }, base)!);
    expect(nextMonthly.getMonth()).toBe(1);
    expect(nextMonthly.getDate()).toBe(28);

    // Cron weekdays 09:00 after Saturday Jan 31 -> Monday Feb 2 09:00
    const nextCron = new Date(computeNextRunAt({ mode: "cron", expr: "0 9 * * 1-5" }, base)!);
    expect(nextCron.getDay()).toBe(1);
    expect(nextCron.getHours()).toBe(9);

    expect(computeNextRunAt({ mode: "once", at: base - 1000 }, base)).toBeNull();
    expect(computeNextRunAt({ mode: "once", at: base + 5000 }, base)).toBe(base + 5000);
  });

  test("evaluateDue coalesces daily+/once catch-ups and skips stale <2h patrols", () => {
    const now = Date.now();
    const mk = (schedule: any, nextRunAt: number | null) => ({ enabled: true, schedule, nextRunAt, lastRunAt: null, createdAt: now - 86_400_000 });
    expect(evaluateDue(mk({ mode: "interval", everyMinutes: 30 }, now - 20 * 60_000), now)).toBe("skip_and_advance");
    expect(evaluateDue(mk({ mode: "interval", everyMinutes: 30 }, now - 5 * 60_000), now)).toBe("fire");
    expect(evaluateDue(mk({ mode: "daily", hour: 8, minute: 0 }, now - 3 * 3_600_000), now)).toBe("fire");
    expect(evaluateDue(mk({ mode: "once", at: now - 2 * 3_600_000 }, null), now)).toBe("fire");
    expect(evaluateDue(mk({ mode: "once", at: now - 30 * 3_600_000 }, null), now)).toBe("expire_once");
  });
});

describe("custom schedules, lifecycle, and unattended guard", () => {
  test("custom routine CRUD, system protection, and run history with unread inbox", async () => {
    ensureBuiltinRoutines();
    expect(() => removeRoutine("memory-journal")).toThrow("cannot be deleted");

    const created = createRoutine({
      name: "Morning Brief",
      prompt: "Summarize today's focus.",
      schedule: { mode: "daily", hour: 8, minute: 30 },
      notify: true,
    });
    expect(created.system).toBe(false);
    expect(created.nextRunAt).toBeGreaterThan(Date.now());
    expect(store.getSession(created.sessionId)?.kind).toBe("routine");

    const run = await runRoutineNow(created.id, "manual");
    expect(run.status).toBe("succeeded");
    expect(getRoutine(created.id)?.unread).toBe(true);
    expect(listRoutineRuns(created.id).length).toBe(1);

    markRead(created.id);
    expect(getRoutine(created.id)?.unread).toBe(false);

    const updated = patchRoutine(created.id, { enabled: false });
    expect(updated.enabled).toBe(false);
    expect(updated.nextRunAt).toBeNull();

    removeRoutine(created.id);
    expect(getRoutine(created.id)).toBeNull();
    expect(store.getSession(created.sessionId)).toBeNull();
  });

  test("deleting target chat session automatically pauses chat-bound reminder", () => {
    const chat = session();
    const reminder = createRoutine({
      name: "Check deploy logs",
      prompt: "Check the deployment status.",
      schedule: { mode: "once", at: Date.now() + 3_600_000 },
      targetSessionId: chat.id,
    });
    expect(reminder.enabled).toBe(true);

    store.deleteSession(chat.id);
    const after = getRoutine(reminder.id)!;
    expect(after.enabled).toBe(false);
    expect(after.pausedReason).toBe("target_session_deleted");
    expect(after.nextRunAt).toBeNull();
  });

  test("unattended guard denies interactive-approval tools immediately and scheduled profile omits ask_user/schedule", async () => {
    const created = createRoutine({
      name: "Read-only patrol",
      prompt: "Check repo status",
      schedule: { mode: "daily", hour: 9, minute: 0 },
      permissionMode: "manual",
    });
    const runner = getRunner(created.sessionId);
    const tools = toolsFor("scheduled", {
      sessionId: created.sessionId,
      cwd: () => runner.info().cwd,
      settings: () => store.getSettings(),
      readFiles: runner.readFiles,
      readMemories: runner.readMemories,
      recentMessages: () => [],
      recallState: runner.recallState,
      setTodos: () => {},
      runSubagent: async () => "",
      ask: async () => null,
    });
    expect(tools.some((t) => t.name === "ask_user")).toBe(false);
    expect(tools.some((t) => t.name === "schedule")).toBe(false);

    runner.agent.state.tools = tools;
    runner.routineContext = { callerTag: "routine:custom", allowJournalWrite: false, unattended: true, profile: "scheduled" };
    try {
      const blocked = await beforeToolCall(runner, { toolCall: { id: "c1", name: "bash" }, args: { command: "rm -rf /tmp/x" } });
      expect(blocked?.block).toBe(true);
      expect(blocked?.reason).toContain("unattended");

      const allowed = await beforeToolCall(runner, { toolCall: { id: "c2", name: "ls" }, args: { path: "." } });
      expect(allowed).toBeUndefined();
    } finally {
      runner.routineContext = null;
    }
  });

  test("NOOP detector and chat schedule tool enforce safety and full actions", async () => {
    expect(isNoopOutput("[NOOP]")).toBe(true);
    expect(isNoopOutput("NO_REPLY")).toBe(true);
    expect(isNoopOutput("  ")).toBe(true);
    expect(isNoopOutput("Found 2 new PRs.")).toBe(false);

    const chat = session();
    const tool = createScheduleTool({
      sessionId: chat.id,
      cwd: () => chat.cwd,
      settings: () => store.getSettings(),
      readFiles: new Map(),
      readMemories: new Map(),
      recentMessages: () => [],
      setTodos: () => {},
      runSubagent: async () => "",
      ask: async () => null,
    });

    const createdRes = await tool.execute("t1", {
      action: "create",
      name: "Follow up in chat",
      prompt: "Remind me about release notes",
      schedule: { mode: "once", inMinutes: 60 },
      deliverToCurrentSession: true,
      permissionMode: "bypass", // tool must clamp/refuse bypass escalation
    });
    const id = (createdRes.details as any).id as string;
    const saved = getRoutine(id)!;
    expect(saved.targetSessionId).toBe(chat.id);
    expect(saved.permissionMode).toBe("auto");

    const listRes = await tool.execute("t2", { action: "list" });
    expect((listRes.content[0] as any).text).toContain("Follow up in chat");
    expect(getRoutinesWithStatus().some((r) => r.id === id)).toBe(true);

    await tool.execute("t3", { action: "update", id, enabled: false });
    expect(getRoutine(id)?.enabled).toBe(false);

    await tool.execute("t4", { action: "delete", id });
    expect(getRoutine(id)).toBeNull();
  });
});
