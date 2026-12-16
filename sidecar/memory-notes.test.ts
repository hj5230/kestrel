// Memory v2 files on disk: 9 kinds, strict dim:value tag schema, 2000-char limit, journal write guard, migration.
import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import * as store from "./db";
import { allMemories, getMemory, hashMemory, migrateMemories, writeMemory } from "./memory";
import { prepareMemory } from "./memory-retrieval";
import { memoryTools } from "./tools/memory";
import { useMemoryFixture, input } from "./testing/memory-fixture";

useMemoryFixture();

test("migration backs up exact bytes, maps legacy types, preserves body/date and gives stable identity", () => {
  const dir = path.join(process.env.KESTREL_MEMORY_DIR!, "people"); fs.mkdirSync(dir, { recursive: true });
  const old = '---\ndescription: "A person"\ntype: "feedback"\nmodified: "2025-01-01T00:00:00.000Z"\n---\n\nA remembered rule.\n';
  fs.writeFileSync(path.join(dir, "someone.md"), old);
  expect(migrateMemories()).toBe(1);
  const m = getMemory("people/someone")!;
  expect(m.id.startsWith("mem_")).toBe(true);
  expect(m.kind).toBe("rule");
  expect(m.content).toBe("A remembered rule.");
  expect(m.modifiedAt).toBe(Date.parse("2025-01-01"));
  expect(fs.readFileSync(path.join(process.env.KESTREL_MEMORY_DIR!, ".migration-v2/people/someone.md"), "utf8")).toBe(old);
  expect(migrateMemories()).toBe(0);
  const renamed = writeMemory({ ...m, topic: "contacts", name: "alias" }, { from: m.id, expectedRevision: m.revision }).entry;
  expect(renamed.id).toBe(m.id);
  expect(getMemory("people/someone")).toBeNull();
  expect(getMemory(m.id)?.locator).toBe("contacts/alias");
});

test("updates require a current read revision, history is recoverable and secrets are rejected", () => {
  const m = writeMemory(input()).entry;
  expect(() => writeMemory(input("tea", "Changed"))).toThrow("not read");
  const updated = writeMemory(input("tea", "Prefers green tea."), { from: m.id, expectedRevision: m.revision }).entry;
  expect(() => writeMemory(input(), { from: m.id, expectedRevision: m.revision })).toThrow("Memory changed");
  expect(fs.existsSync(path.join(process.env.KESTREL_MEMORY_DIR!, ".history", m.id, `${m.revision}.md`))).toBe(true);
  expect(updated.revision).not.toBe(m.revision);
  expect(() => writeMemory(input("secret", "password=verysecretpassword"))).toThrow("secret");
});

test("strict kind, tag schema, 2000-char limit, event when requirement, and journal write guard", () => {
  expect(() => writeMemory({ ...input(), kind: "preference" as any })).toThrow("kind must be one of");
  expect(() => writeMemory({ ...input("big", "x".repeat(2005)) })).toThrow("under 2000");
  expect(() => writeMemory({ topic: "events", name: "dinner", kind: "event", description: "Dinner", content: "Had dinner." })).toThrow('requires a "when"');
  expect(() => writeMemory({ topic: "events", name: "dinner", kind: "event", when: "not-a-date", description: "Dinner", content: "Had dinner." })).toThrow("Invalid when");
  const ev = writeMemory({ topic: "events", name: "dinner", kind: "event", when: "2026-12-10", tags: ["person:舒国恒", "topic:social/dinner"], description: "Dinner", content: "Had dinner." }).entry;
  expect(ev.tags).toEqual(["person:舒国恒", "topic:social/dinner"]);

  // Custom dimension registration + enum validation
  expect(() => writeMemory({ ...input("mood-bad"), tags: ["mood:happy"] })).toThrow('Unknown tag dimension "mood"');
  const withDim = writeMemory({
    ...input("mood-ok"),
    defineDimensions: [{ name: "mood", format: "enum", description: "Mood state", values: ["calm", "tense"] }],
    tags: ["mood:calm"],
  }).entry;
  expect(withDim.tags).toEqual(["mood:calm"]);
  expect(() => writeMemory({ ...input("mood-invalid"), tags: ["mood:angry"] })).toThrow("must be one of: calm, tense");

  // Journal guard: blocked without allowJournalWrite, permitted with it
  expect(() => writeMemory({ topic: "journal/day", name: "2026-12-14", kind: "journal", description: "Day", content: "Summary" })).toThrow("read-only");
  const j = writeMemory(
    { topic: "journal/day", name: "2026-12-14", kind: "journal", description: "Day", content: "Summary" },
    { allowJournalWrite: true },
  ).entry;
  expect(j.locator).toBe("journal/day/2026-12-14");
  expect(getMemory("journal/day/2026-12-14")?.kind).toBe("journal");
});

test("memory_read records revision internally without exposing raw SHA and permits memory_write updates", async () => {
  const m = writeMemory(input()).entry; await prepareMemory(store.getSettings());
  const read = new Map<string, string>();
  const tools = memoryTools({ settings: store.getSettings, sessionId: "s", readMemories: read } as any, { readOnly: false });
  const readTool = tools.find((t) => t.name === "memory_read")!;
  const writeTool = tools.find((t) => t.name === "memory_write")!;
  await expect(writeTool.execute("w", { ...input(), id: m.id })).rejects.toThrow("not read");
  const readRes = await readTool.execute("r", { ids: [m.id] });
  expect((readRes.content[0] as any).text).not.toContain(m.revision);
  await writeTool.execute("w", { ...input("tea", "Prefers mint tea."), id: m.id });
  expect(getMemory(m.id)?.content).toBe("Prefers mint tea.");
  expect(hashMemory("x")).toHaveLength(64);
});

test("migration preserves missing timestamps and resolves copied identities without changing bodies", () => {
  const dir = path.join(process.env.KESTREL_MEMORY_DIR!, "people"); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "original.md");
  fs.writeFileSync(file, '---\r\ndescription: "Original"\r\n---\r\nA fact.\r\n');
  fs.utimesSync(file, new Date("2024-01-01"), new Date("2024-01-01"));
  const before = getMemory("people/original")!;
  migrateMemories();
  const original = getMemory("people/original")!;
  expect(original.modifiedAt).toBe(before.modifiedAt);
  expect(original.content).toBe(before.content);
  fs.copyFileSync(file, path.join(dir, "copy.md"));
  migrateMemories();
  expect(new Set(allMemories().map((m) => m.id)).size).toBe(2);
  expect(migrateMemories()).toBe(0);
});
