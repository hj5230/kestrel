// Logical day/week/month journal IDs using a configurable local day-start hour (default 4:00 AM).

const pad2 = (n: number) => String(n).padStart(2, "0");

export interface LogicalDate {
  year: number;
  month: number;
  day: number;
  ymd: string;
  ym: string;
  /** 1 = Monday .. 7 = Sunday */
  isoWeekday: number;
}

/** Shifts timestamps before `dayStartHour` (e.g. 00:00–03:59) back to the previous calendar day. */
export function logicalDate(nowMs: number, dayStartHour = 4): LogicalDate {
  const d = new Date(nowMs);
  if (d.getHours() < dayStartHour) {
    d.setDate(d.getDate() - 1);
  }
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const rawDow = d.getDay(); // 0 = Sun
  const isoWeekday = rawDow === 0 ? 7 : rawDow;
  return {
    year,
    month,
    day,
    ymd: `${year}-${pad2(month)}-${pad2(day)}`,
    ym: `${year}-${pad2(month)}`,
    isoWeekday,
  };
}

function addDays(year: number, month: number, day: number, delta: number): Date {
  return new Date(year, month - 1, day + delta, 12, 0, 0, 0);
}

function fmtYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function fmtMd(d: Date): string {
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Standard ISO-8601 week number (1..53) for a local calendar date. */
export function isoWeekNumber(year: number, month: number, day: number): number {
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export interface WeekDescriptor {
  id: string;
  mondayYmd: string;
  sundayYmd: string;
  isoWeek: number;
  header: string;
  dayIds: string[];
}

function weekFromMonday(monday: Date): WeekDescriptor {
  const sunday = addDays(monday.getFullYear(), monday.getMonth() + 1, monday.getDate(), 6);
  const mondayYmd = fmtYmd(monday);
  const sundayYmd = fmtYmd(sunday);
  const isoWeek = isoWeekNumber(monday.getFullYear(), monday.getMonth() + 1, monday.getDate());
  const dayIds: string[] = [];
  for (let i = 0; i < 7; i++) {
    dayIds.push(`journal/day/${fmtYmd(addDays(monday.getFullYear(), monday.getMonth() + 1, monday.getDate(), i))}`);
  }
  const endLabel = monday.getFullYear() === sunday.getFullYear() ? fmtMd(sunday) : sundayYmd;
  return {
    id: `journal/week/${mondayYmd}`,
    mondayYmd,
    sundayYmd,
    isoWeek,
    header: `${mondayYmd} ~ ${endLabel} · ISO 第 ${isoWeek} 周`,
    dayIds,
  };
}

export interface CurrentJournals {
  todayId: string;
  todayYmd: string;
  yesterdayId: string;
  yesterdayYmd: string;
  week: WeekDescriptor;
  prevWeek: WeekDescriptor;
  monthId: string;
  monthYm: string;
  prevMonthId: string;
  prevMonthYm: string;
}

export function currentJournalDescriptors(nowMs = Date.now(), dayStartHour = 4): CurrentJournals {
  const ld = logicalDate(nowMs, dayStartHour);
  const yesterday = addDays(ld.year, ld.month, ld.day, -1);
  const yesterdayYmd = fmtYmd(yesterday);
  const monday = addDays(ld.year, ld.month, ld.day, -(ld.isoWeekday - 1));
  const prevMonday = addDays(monday.getFullYear(), monday.getMonth() + 1, monday.getDate(), -7);
  const prevMonthDate = new Date(ld.year, ld.month - 2, 1, 12, 0, 0, 0);
  const prevMonthYm = `${prevMonthDate.getFullYear()}-${pad2(prevMonthDate.getMonth() + 1)}`;
  return {
    todayId: `journal/day/${ld.ymd}`,
    todayYmd: ld.ymd,
    yesterdayId: `journal/day/${yesterdayYmd}`,
    yesterdayYmd,
    week: weekFromMonday(monday),
    prevWeek: weekFromMonday(prevMonday),
    monthId: `journal/month/${ld.ym}`,
    monthYm: ld.ym,
    prevMonthId: `journal/month/${prevMonthYm}`,
    prevMonthYm,
  };
}
