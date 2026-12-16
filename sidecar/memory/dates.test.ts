// Tests for 4:00 AM logical day boundary, Monday-based week IDs, and ISO week headers.
import { expect, test } from "bun:test";
import { currentJournalDescriptors, isoWeekNumber, logicalDate } from "./dates";

test("4:00 AM day boundary shifts 00:00–03:59 back to previous calendar day", () => {
  const lateNight = new Date(2026, 11, 14, 2, 30, 0).getTime(); // Dec 14 02:30
  expect(logicalDate(lateNight, 4).ymd).toBe("2026-12-13");

  const earlyMorning = new Date(2026, 11, 14, 4, 1, 0).getTime(); // Dec 14 04:01
  expect(logicalDate(earlyMorning, 4).ymd).toBe("2026-12-14");
});

test("week IDs use Monday date and accurate ISO week numbers across month boundaries", () => {
  expect(isoWeekNumber(2026, 11, 30)).toBe(49);
  expect(isoWeekNumber(2026, 12, 1)).toBe(49);
  expect(isoWeekNumber(2026, 12, 7)).toBe(50);
  expect(isoWeekNumber(2026, 12, 14)).toBe(51);

  const dec1 = new Date(2026, 11, 1, 10, 0, 0).getTime(); // Tuesday Dec 1, 2026
  const d1 = currentJournalDescriptors(dec1, 4);
  expect(d1.todayId).toBe("journal/day/2026-12-01");
  expect(d1.yesterdayId).toBe("journal/day/2026-11-30");
  expect(d1.week.id).toBe("journal/week/2026-11-30");
  expect(d1.week.isoWeek).toBe(49);
  expect(d1.week.header).toBe("2026-11-30 ~ 12-06 · ISO 第 49 周");
  expect(d1.monthId).toBe("journal/month/2026-12");
  expect(d1.prevMonthId).toBe("journal/month/2026-11");

  const dec14 = new Date(2026, 11, 14, 15, 0, 0).getTime(); // Monday Dec 14, 2026
  const d14 = currentJournalDescriptors(dec14, 4);
  expect(d14.week.id).toBe("journal/week/2026-12-14");
  expect(d14.week.isoWeek).toBe(51);
  expect(d14.week.header).toBe("2026-12-14 ~ 12-20 · ISO 第 51 周");
});
