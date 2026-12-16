// Pure local-time schedule parser, 5-field cron evaluator, and wake-from-sleep catch-up rules for routines.
import type { RoutineInfo, RoutineSchedule } from "../../shared/protocol";

const MIN_INTERVAL_MINUTES = 5;
const MAX_INTERVAL_MINUTES = 43_200; // 30 days
const HIGH_FREQ_CUTOFF_MINUTES = 120;
const HIGH_FREQ_GRACE_MS = 15 * 60_000;
const ONCE_CATCHUP_MS = 24 * 3_600_000;

interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  doms: Set<number>;
  months: Set<number>;
  dows: Set<number>;
  domWild: boolean;
  dowWild: boolean;
}

function parseField(part: string, min: number, max: number, normalize?: (n: number) => number): { values: Set<number>; wild: boolean } {
  const trimmed = part.trim();
  if (!trimmed) throw new Error("Empty cron field");
  const values = new Set<number>();
  const wild = trimmed === "*";
  for (const token of trimmed.split(",")) {
    const [rangePart, stepPart] = token.split("/");
    if (token.split("/").length > 2) throw new Error(`Invalid cron token "${token}"`);
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) throw new Error(`Invalid cron step "${token}"`);
    let start: number;
    let end: number;
    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart.includes("-")) {
      const [a, b] = rangePart.split("-").map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) {
        throw new Error(`Invalid cron range "${token}"`);
      }
      start = a;
      end = b;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid cron value "${token}"`);
      start = n;
      end = stepPart !== undefined ? max : n;
    }
    for (let v = start; v <= end; v += step) values.add(normalize ? normalize(v) : v);
  }
  if (values.size === 0) throw new Error(`Cron field "${part}" matched no values`);
  return { values, wild };
}

export function parseCron(expr: string): ParsedCron {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("Cron expression must have 5 fields (minute hour day-of-month month day-of-week)");
  const m = parseField(parts[0], 0, 59);
  const h = parseField(parts[1], 0, 23);
  const dom = parseField(parts[2], 1, 31);
  const mon = parseField(parts[3], 1, 12);
  const dow = parseField(parts[4], 0, 7, (n) => (n === 7 ? 0 : n));
  return { minutes: m.values, hours: h.values, doms: dom.values, months: mon.values, dows: dow.values, domWild: dom.wild, dowWild: dow.wild };
}

export function validateCron(expr: string): string | null {
  try {
    parseCron(expr);
    return null;
  } catch (e: any) {
    return e?.message ?? "Invalid cron expression";
  }
}

const clampInt = (n: unknown, min: number, max: number, fallback: number) => {
  const v = typeof n === "number" ? Math.round(n) : Number.parseInt(String(n ?? ""), 10);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};

/** Normalize structured or legacy schedule objects into a validated RoutineSchedule. */
export function normalizeSchedule(raw: unknown): RoutineSchedule {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  // Legacy Memory v2 schedule formats: { intervalHours: 4 } and { dailyHour: 4 }
  if (!obj.mode) {
    if (typeof obj.intervalHours === "number") {
      return { mode: "interval", everyMinutes: clampInt(obj.intervalHours * 60, MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES, 240) };
    }
    if (typeof obj.dailyHour === "number") {
      return { mode: "daily", hour: clampInt(obj.dailyHour, 0, 23, 4), minute: 0 };
    }
  }
  switch (obj.mode) {
    case "interval": {
      const mins = obj.everyMinutes !== undefined ? obj.everyMinutes : typeof obj.everyHours === "number" ? obj.everyHours * 60 : 60;
      return { mode: "interval", everyMinutes: clampInt(mins, MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES, 60) };
    }
    case "daily":
      return { mode: "daily", hour: clampInt(obj.hour, 0, 23, 9), minute: clampInt(obj.minute, 0, 59, 0) };
    case "weekly": {
      const rawDays = Array.isArray(obj.days) ? obj.days : [1];
      const days = [...new Set(rawDays.map((d) => clampInt(d, 0, 6, 1)))].sort((a, b) => a - b);
      return { mode: "weekly", days: days.length ? days : [1], hour: clampInt(obj.hour, 0, 23, 9), minute: clampInt(obj.minute, 0, 59, 0) };
    }
    case "monthly":
      return { mode: "monthly", day: clampInt(obj.day, 1, 31, 1), hour: clampInt(obj.hour, 0, 23, 9), minute: clampInt(obj.minute, 0, 59, 0) };
    case "once": {
      if (typeof obj.inMinutes === "number" && Number.isFinite(obj.inMinutes) && obj.inMinutes > 0) {
        return { mode: "once", at: Date.now() + Math.round(obj.inMinutes * 60_000) };
      }
      const at = typeof obj.at === "number" ? obj.at : Date.parse(String(obj.at ?? ""));
      if (!Number.isFinite(at)) throw new Error("One-time schedule requires a valid timestamp or inMinutes");
      return { mode: "once", at };
    }
    case "cron": {
      const expr = String(obj.expr ?? "").trim();
      const err = validateCron(expr);
      if (err) throw new Error(err);
      return { mode: "cron", expr };
    }
    default:
      throw new Error(`Unsupported schedule mode "${String(obj.mode ?? "")}"`);
  }
}

function daysInMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate();
}

function nextCronMatch(expr: string, afterMs: number): number | null {
  const c = parseCron(expr);
  const d = new Date(afterMs);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limitYear = d.getFullYear() + 5;
  while (d.getFullYear() <= limitYear) {
    if (!c.months.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    const domOk = c.doms.has(d.getDate());
    const dowOk = c.dows.has(d.getDay());
    const dayOk = c.domWild && c.dowWild ? true : c.domWild ? dowOk : c.dowWild ? domOk : domOk || dowOk;
    if (!dayOk) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!c.hours.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!c.minutes.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1, 0, 0);
      continue;
    }
    return d.getTime();
  }
  return null;
}

/** Next local-time trigger strictly after `afterMs` (or null when a one-time schedule has already passed). */
export function computeNextRunAt(schedule: RoutineSchedule, afterMs: number): number | null {
  switch (schedule.mode) {
    case "once":
      return schedule.at > afterMs ? schedule.at : null;
    case "interval":
      return afterMs + schedule.everyMinutes * 60_000;
    case "daily": {
      const d = new Date(afterMs);
      d.setHours(schedule.hour, schedule.minute, 0, 0);
      if (d.getTime() <= afterMs) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    case "weekly": {
      const allowed = new Set(schedule.days);
      for (let offset = 0; offset <= 7; offset++) {
        const d = new Date(afterMs);
        d.setDate(d.getDate() + offset);
        d.setHours(schedule.hour, schedule.minute, 0, 0);
        if (allowed.has(d.getDay()) && d.getTime() > afterMs) return d.getTime();
      }
      return null;
    }
    case "monthly": {
      const base = new Date(afterMs);
      for (let mOff = 0; mOff <= 2; mOff++) {
        const y = base.getFullYear() + Math.floor((base.getMonth() + mOff) / 12);
        const m0 = (base.getMonth() + mOff) % 12;
        const clampedDay = Math.min(schedule.day, daysInMonth(y, m0));
        const d = new Date(y, m0, clampedDay, schedule.hour, schedule.minute, 0, 0);
        if (d.getTime() > afterMs) return d.getTime();
      }
      return null;
    }
    case "cron":
      return nextCronMatch(schedule.expr, afterMs);
  }
}

export type DueAction = "wait" | "fire" | "skip_and_advance" | "expire_once";

/** Common-sense catch-up policy: never burst missed runs; high-freq (<2h) skips stale windows, daily+/once catch up once. */
export function evaluateDue(routine: Pick<RoutineInfo, "enabled" | "schedule" | "nextRunAt" | "lastRunAt" | "createdAt">, nowMs: number): DueAction {
  if (!routine.enabled) return "wait";
  if (routine.schedule.mode === "once") {
    if (nowMs < routine.schedule.at) return "wait";
    return nowMs - routine.schedule.at <= ONCE_CATCHUP_MS ? "fire" : "expire_once";
  }
  const dueAt = routine.nextRunAt ?? computeNextRunAt(routine.schedule, routine.lastRunAt ?? routine.createdAt);
  if (dueAt === null || nowMs < dueAt) return "wait";
  if (routine.schedule.mode === "interval" && routine.schedule.everyMinutes < HIGH_FREQ_CUTOFF_MINUTES) {
    if (nowMs - dueAt > HIGH_FREQ_GRACE_MS) return "skip_and_advance";
  }
  return "fire";
}
