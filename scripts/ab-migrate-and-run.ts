// Runs unified life-profile + legacy memory governance migration, vector rebuild, journal routine, and recall smoke test on Group B ONLY.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../sidecar/db";
import { setAppInfo } from "../sidecar/app-info";
import { SHELL, which } from "../sidecar/env";
import { settingsFilePath } from "../sidecar/db/settings-file";
import { allMemories, getMemory } from "../sidecar/memory";
import { prepareMemory } from "../sidecar/memory-retrieval";
import { indexSessionScenes } from "../sidecar/history/semantic";
import { createRecallWindowState, runMemoryRecall } from "../sidecar/memory/recall";
import { runRoutineNow } from "../sidecar/routines/scheduler";

const HOME = os.homedir();
const AB_ROOT = path.join(HOME, ".kestrel-ab-memory-v2");
const AB_DATA = path.join(AB_ROOT, "data");
const AB_MEM = path.join(AB_ROOT, "memory");
const LIFE_DIR = path.join(HOME, "Code", "github", "life-profile", "docs");
const REGULAR_CHAT_ID = "d24922093e754420";

process.env.KESTREL_MEMORY_DIR = AB_MEM;
store.openDb(AB_DATA, false);
setAppInfo({
  version: "0.3.0-beta.1-ab",
  dataDir: AB_DATA,
  dbPath: store.dbPath,
  settingsPath: settingsFilePath(),
  home: HOME,
  platform: process.platform,
  dev: false,
  ripgrep: !!which("rg"),
  shell: SHELL,
});

function readTrimmed(file: string, maxChars: number): string {
  try {
    const t = fs.readFileSync(file, "utf8").trim();
    return t.length > maxChars ? t.slice(0, maxChars) + "\n...(truncated)..." : t;
  } catch {
    return "";
  }
}

const hasCanonicalSelf = !!(getMemory("self/identity") && getMemory("self/current") && getMemory("self/inner"));

if (!hasCanonicalSelf) {
  const lifeContext = [
    "The user retired ~/Code/github/life-profile. Migrate ALL biographical facts, people, timeline, self-perception, and interaction boundaries below into clean Kestrel Memory v2 cards.",
    "DO NOT keep any instructions telling the assistant to read/edit ~/Code/github/life-profile.",
    "Required canonical cards (<=2000 chars each): self/identity, self/current, self/inner, people/liuzhiruo (aliases=['刘芷婼','老姐','liuzhiruo']), people/anqi (aliases=['安琪','老妹']), people/shuguoheng, people/yuzhijun, people/parents, people/longstanding-friend, period/*, rules/conversation-style.",
    "\n### working-state.md\n" + readTrimmed(path.join(LIFE_DIR, "working-state.md"), 12000),
    "\n### full-profile.md\n" + readTrimmed(path.join(LIFE_DIR, "full-profile.md"), 12000),
    "\n### timeline.md\n" + readTrimmed(path.join(LIFE_DIR, "timeline.md"), 10000),
  ].join("\n\n");

  console.log("=== Stage 1: Running Governance Routine (life-profile + legacy migration) ===");
  const gov1 = await runRoutineNow("memory-governance", "manual", { extraContext: lifeContext });
  console.log("Gov pass 1:", { status: gov1.status, durationMs: gov1.durationMs, cost: gov1.usageCost, stats: gov1.stats, error: gov1.error });
} else {
  console.log("=== Stage 1: Canonical self/people/period/rules already exist; skipping full import ===");
}

const stillOversized = allMemories().filter((m) => m.kind !== "journal" && m.content.length > 2000);
const legacyDupes = [
  "people/relationship-work-only-concern-2026-11-03",
  "people/self-perception-and-she-left-2026-12",
  "people/background",
  "people/colleague-relationship",
  "people/education",
  "people/family-background",
  "people/social-circle-friends-2026-12",
  "preferences/conversation-style",
  "preferences/ai-sensitive-topic-feedback",
  "preferences/relationship-no-probes",
].filter((loc) => !!getMemory(loc));

if (stillOversized.length || legacyDupes.length) {
  console.log(`=== Stage 1b: Fast governance cleanup (oversized=${stillOversized.length}, superseded=${legacyDupes.length}) ===`);
  const gov2 = await runRoutineNow("memory-governance", "manual", {
    extraContext:
      "Fast focused cleanup pass (finish in <=3 tool rounds, do NOT re-read already clean cards unless needed):\n" +
      "1. These superseded/oversized legacy notes were already distilled into canonical self/*, people/*, period/*, rules/* cards in pass 1. Call memory_delete on them in parallel with `mergedInto` pointing to the canonical locator:\n" +
      legacyDupes.map((l) => `   - ${getMemory(l)?.id} (${l})`).join("\n") +
      (stillOversized.length ? `\n2. Ensure zero non-journal notes exceed 2000 chars:\n` + stillOversized.map((m) => `   - ${m.id} (${m.locator}, ${m.content.length}ch)`).join("\n") : ""),
  });
  console.log("Gov cleanup:", { status: gov2.status, durationMs: gov2.durationMs, cost: gov2.usageCost, stats: gov2.stats, error: gov2.error });
  if (gov2.status !== "succeeded") {
    console.error("Governance cleanup failed:", gov2.error);
    process.exit(1);
  }
}

console.log("=== Stage 2: Rebuilding Group B memory & session scene vector indexes ===");
const settings = store.getSettings();
await prepareMemory(settings);
await indexSessionScenes(settings, AB_DATA);

console.log("=== Stage 3: Running Journal Routine manually once ===");
const jRun = await runRoutineNow("memory-journal", "manual");
console.log("Journal run:", { status: jRun.status, durationMs: jRun.durationMs, cost: jRun.usageCost, stats: jRun.stats, error: jRun.error });
if (jRun.status !== "succeeded" && jRun.status !== "skipped") {
  console.error("Journal routine failed:", jRun.error);
  process.exit(1);
}

console.log("=== Stage 4: Corpus Summary & memory_recall Smoke Test ===");
const all = allMemories();
const byKind: Record<string, number> = {};
for (const m of all) byKind[m.kind] = (byKind[m.kind] ?? 0) + 1;
const oversizedAfter = all.filter((m) => m.content.length > (m.kind === "journal" ? 3000 : 2000));
console.log("Total memories:", all.length, "By kind:", byKind, "Oversized remaining:", oversizedAfter.map((m) => `${m.locator}(${m.content.length})`));
console.log("Journals:", all.filter((m) => m.kind === "journal").map((m) => `${m.locator}: ${m.description}`));

const msgs = store.loadMessages(REGULAR_CHAT_ID).map((m) => m.message);
const recallRes = await runMemoryRecall({
  settings: store.getSettings(),
  sessionId: REGULAR_CHAT_ID,
  recentMessages: msgs,
  windowState: createRecallWindowState(),
  readMemories: new Map(),
});
console.log("Smoke-test memory_recall details:", recallRes.details);
console.log("Smoke-test preview (first 1000 chars):\n" + recallRes.text.slice(0, 1000));
