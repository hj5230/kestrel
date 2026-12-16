// Tests for built-in routines: hidden routine session, fresh compaction boundary, skip-on-no-input, mock execution.
import { expect, test } from "bun:test";
import * as store from "../db";
import { writeMemory } from "../memory";
import { currentJournalDescriptors } from "../memory/dates";
import { ensureBuiltinRoutines, listRoutineRuns } from "./store";
import { runRoutineNow } from "./scheduler";
import { useMemoryFixture, session } from "../testing/memory-fixture";

useMemoryFixture();

test("built-in routines create hidden kind='routine' sessions excluded from main listSessions", () => {
  const routines = ensureBuiltinRoutines();
  expect(routines.map((r) => r.id).sort()).toEqual(["memory-governance", "memory-journal"]);
  const mainList = store.listSessions();
  expect(mainList.some((s) => s.kind === "routine")).toBe(false);
  for (const r of routines) {
    expect(store.getSession(r.sessionId)?.kind).toBe("routine");
  }
});

test("journal routine skips without LLM call when there is no new input and today journal already exists", async () => {
  const desc = currentJournalDescriptors(Date.now(), 4);
  writeMemory({ topic: "journal/day", name: desc.todayYmd, kind: "journal", description: "Already done", content: "Done." }, { allowJournalWrite: true });
  const routines = ensureBuiltinRoutines();
  const journal = routines.find((r) => r.id === "memory-journal")!;
  store.db.run("UPDATE routines SET state_json = ? WHERE id = ?", [JSON.stringify({ lastCursorAt: Date.now() + 60_000, lastDayId: desc.todayId }), journal.id]);

  const run = await runRoutineNow("memory-journal", "scheduled");
  expect(run.status).toBe("skipped");
  expect(run.skippedReason).toBe("no_new_input");
});

test("journal and governance routines run with fresh compaction boundaries on subsequent runs", async () => {
  const main = session();
  store.appendMessage(main.id, { role: "user", content: "Today I worked on Kestrel memory v2.", timestamp: Date.now() });

  const run1 = await runRoutineNow("memory-journal", "manual");
  expect(run1.status).toBe("succeeded");
  const journalRoutine = ensureBuiltinRoutines().find((r) => r.id === "memory-journal")!;
  expect(store.listCompactions(journalRoutine.sessionId).length).toBe(0);

  // Add another message and run again -> must insert a fresh compaction boundary before run 2
  store.appendMessage(main.id, { role: "user", content: "Later I tested routines.", timestamp: Date.now() + 1000 });
  const run2 = await runRoutineNow("memory-journal", "manual");
  expect(run2.status).toBe("succeeded");
  expect(store.listCompactions(journalRoutine.sessionId).length).toBe(1);
  expect(listRoutineRuns("memory-journal").length).toBe(2);

  const govRun = await runRoutineNow("memory-governance", "manual");
  expect(govRun.status).toBe("succeeded");
});
