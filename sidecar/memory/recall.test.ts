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

test("memory_recall surfaces matching recent past sessions, lists unconsolidated sessions, and suppresses unrelated noise", async () => {
  store.saveSettings({ memoryJournalBeta: true, memoryMinScore: 0.25, memorySessionMinScore: 0.3 });
  const unrelatedEvent = writeMemory({
    topic: "events",
    name: "crm-fall-apart",
    kind: "event",
    when: "2025-10",
    tags: ["person:安琪", "topic:work/crm"],
    description: "2025 秋 CRM 价值感崩塌",
    content: "毕业后失去主线与组织变动。",
  }).entry;
  store.recordImpressions([unrelatedEvent.id]);
  store.recordOpens([unrelatedEvent.id]);

  // Previous session finished moments ago (before journal routine ran)
  const prev = session();
  store.updateSession(prev.id, { title: "日本站白胎抓地力" });
  store.appendMessage(prev.id, { role: "user", content: "在 F1 25 游戏里日本站是不是不能用白胎，完全没抓地力", timestamp: Date.now() - 60_000 });
  store.appendMessage(prev.id, { role: "assistant", content: [{ type: "text", text: "F1 25 铃鹿白胎热胎慢、抓地力差，建议红黄黄两停。" }], timestamp: Date.now() - 55_000 } as any);

  const cur = session();
  store.updateSession(cur.id, { title: "F1 25日本站白胎策略" });
  const state = createRecallWindowState();
  const r1 = await runMemoryRecall({
    settings: store.getSettings(),
    sessionId: cur.id,
    recentMessages: [{ role: "user", content: "在f1 25里 日本站100%长度 是不是应该避免用白胎 红白一停是不是挺傻逼的", timestamp: Date.now() }],
    windowState: state,
    readMemories: new Map(),
  });

  // Recalls the just-asked matching session and notes unconsolidated journal status
  expect(r1.text).toContain("[Related Past Sessions]");
  expect(r1.text).toContain(prev.id);
  expect(r1.text).toContain("日本站白胎抓地力");
  expect(r1.text).toContain("unconsolidated_recent_sessions:");
  // Does NOT leak unrelated CRM/person tag dumps or 0-score recent/popular CRM events
  expect(r1.text).not.toContain("person: 安琪");
  expect(r1.text).not.toContain(unrelatedEvent.id);

  // Second turn on same topic deduplicates the already-surfaced session
  const r2 = await runMemoryRecall({
    settings: store.getSettings(),
    sessionId: cur.id,
    recentMessages: [{ role: "user", content: "那日本站白胎胎温正常为啥还是没抓地力", timestamp: Date.now() }],
    windowState: state,
    readMemories: new Map(),
  });
  expect(r2.text).not.toContain(`<session id="${prev.id}"`);

  // Completely unrelated new topic with high session threshold recalls 0 sessions and 0 unrelated notes
  const unrelatedSession = session();
  store.updateSession(unrelatedSession.id, { title: "塔希提介绍" });
  const r3 = await runMemoryRecall({
    settings: store.getSettings(),
    sessionId: unrelatedSession.id,
    recentMessages: [{ role: "user", content: "介绍下南太平洋塔希提岛的地理和珊瑚礁泻湖", timestamp: Date.now() }],
    windowState: createRecallWindowState(),
    readMemories: new Map(),
  });
  expect(r3.text).not.toContain("[Related Past Sessions]");
  expect(r3.text).not.toContain(unrelatedEvent.id);
});
