// Tests for 5-channel memory_recall: priority ③>②>①>④>⑤, alias entity hit, window dedup, CTR downranking, governance notices.
import { expect, test } from "bun:test";
import * as store from "../db";
import { writeMemory } from "../memory";
import { createRecallWindowState, runMemoryRecall } from "./recall";
import { currentJournalDescriptors } from "./dates";
import { useMemoryFixture, session } from "../testing/memory-fixture";

useMemoryFixture();

test("5-channel recall surfaces baseline rules, self/current, alias entity hits, and deduplicates across turns", async () => {
  store.saveSettings({ memoryJournalBeta: true });
  const rule = writeMemory({ topic: "rules", name: "style", kind: "rule", description: "No lecturing", content: "Stand with the user." }).entry;
  const selfCur = writeMemory({ topic: "self", name: "current", kind: "self", description: "Current life state", content: "Working in Beijing." }).entry;
  const person = writeMemory({ topic: "people", name: "liuzhiruo", kind: "person", aliases: ["老姐"], tags: ["person:刘芷婼"], description: "Colleague LZR", content: "CRM colleague." }).entry;
  const desc = currentJournalDescriptors(Date.now(), 4);
  writeMemory({ topic: "journal/day", name: desc.todayYmd, kind: "journal", description: "Today's journal", content: "Worked on Kestrel." }, { allowJournalWrite: true });

  const info = session();
  const state = createRecallWindowState();
  const read = new Map<string, string>();
  const r1 = await runMemoryRecall({
    settings: store.getSettings(),
    sessionId: info.id,
    recentMessages: [{ role: "user", content: "今天又看见老姐了", timestamp: Date.now() }],
    windowState: state,
    readMemories: read,
  });

  expect(r1.text).toContain("[Memory Overview]");
  expect(r1.text).toContain("[Current Journals]");
  expect(r1.text).toContain(rule.id);
  expect(r1.text).toContain(selfCur.id);
  expect(r1.text).toContain(person.id);
  expect(r1.text).toContain("via=baseline");
  expect(r1.text).toContain("via=entity");
  expect((r1.details.entityMatches as string[])[0]).toContain("老姐->people/liuzhiruo");

  // Second recall in same compaction window deduplicates already-exposed items and shows governance notices
  store.recordGovernanceEvent({ memoryId: person.id, locator: person.locator, action: "updated", summary: "Merged colleague note" });
  const r2 = await runMemoryRecall({
    settings: store.getSettings(),
    sessionId: info.id,
    recentMessages: [{ role: "user", content: "继续聊聊老姐", timestamp: Date.now() }],
    windowState: state,
    readMemories: read,
  });
  expect(r2.text).not.toContain("[Memory Overview]");
  expect(r2.text).toContain("[Updates since last recall]");
  expect(r2.text).toContain("Merged colleague note");
  expect((r2.details.returnedIds as string[])).not.toContain(person.id);
  expect(Number(r2.details.dedupSkippedCount)).toBeGreaterThanOrEqual(3);
});

test("high-impression zero-open dormant notes are suppressed in recent/popular channels", async () => {
  const dormant = writeMemory({ topic: "knowledge", name: "old-curl", kind: "knowledge", description: "One-off curl", content: "curl test" }).entry;
  for (let i = 0; i < 7; i++) store.recordImpressions([dormant.id]);
  const popular = writeMemory({ topic: "knowledge", name: "useful-doc", kind: "knowledge", description: "Useful doc", content: "Important architecture." }).entry;
  store.recordImpressions([popular.id]);
  store.recordOpens([popular.id]);

  const info = session();
  const r = await runMemoryRecall({
    settings: store.getSettings(),
    sessionId: info.id,
    recentMessages: [],
    windowState: createRecallWindowState(),
    readMemories: new Map(),
  });
  const byCh = r.details.returnedByChannel as Record<string, string[]>;
  const returned = r.details.returnedIds as string[];
  expect(returned).not.toContain(dormant.id);
  expect(returned).toContain(popular.id);
  expect([...(byCh.recent ?? []), ...(byCh.popular ?? [])]).toContain(popular.id);
});
