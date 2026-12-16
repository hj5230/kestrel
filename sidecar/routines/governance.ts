// Nightly / Manual Memory Governance Routine: enforce canonical 9-kind directory structure,
// human-readable Chinese titles, tight entity/self consolidation, and ruthless junk removal.
import type { RoutineInfo, RoutineRunInfo } from "../../shared/protocol";
import * as store from "../db";
import { allMemories, KIND_DIR } from "../memory";
import { loadTagSchema } from "../memory/tags";
import { executeRoutineInSession } from "./runner";

const SLUG_LIKE = /^[a-z0-9-]+$/i;

export async function runGovernanceRoutine(
  routine: RoutineInfo,
  trigger: RoutineRunInfo["trigger"],
  extraContext?: string,
): Promise<RoutineRunInfo> {
  const all = allMemories();
  const stats = store.getMemoryStatsMap();
  const nonJournal = all.filter((m) => m.kind !== "journal");
  const recentJournals = all
    .filter((m) => m.kind === "journal")
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .slice(0, 7)
    .map((m) => `- ${m.locator}: ${m.description}`)
    .join("\n");

  const schema = loadTagSchema()
    .map((d) => `${d.name} (${d.format}${d.official ? ", official" : ""}${d.values ? `: ${d.values.join("|")}` : ""}) — ${d.description}`)
    .join("\n");

  const inventory = nonJournal
    .map((m) => {
      const st = stats.get(m.id);
      const expectedDir = KIND_DIR[m.kind];
      const flags = [
        m.topic !== expectedDir ? `WRONG_DIR(move:${expectedDir})` : "",
        m.title === m.name || SLUG_LIKE.test(m.title) ? "NEEDS_HUMAN_TITLE" : "",
        m.content.length > 2000 ? `OVERSIZED(${m.content.length}ch)` : `${m.content.length}ch`,
        st ? `imp=${st.impressions}/open=${st.opens}` : "",
        m.aliases.length ? `aliases=[${m.aliases.join(",")}]` : "",
        m.tags.length ? `tags=[${m.tags.join(",")}]` : "",
        m.when ? `when=${m.when}` : "",
      ].filter(Boolean).join(" ");
      return `- ${m.id} | ${m.locator} | title="${m.title}" | [${m.kind}] | ${flags} | ${m.description}`;
    })
    .join("\n");

  const prompt = `Run the Memory Governance routine now. Your goal is a **clean, systematic, human-legible** memory library — NOT a cluttered dump of raw chat scraps.

## Registered Tag Dimensions
${schema}

## Recent Journals
${recentJournals || "(none)"}

## Current Non-Journal Memory Inventory (${nonJournal.length} notes)
${inventory || "(empty)"}
${extraContext ? `\n## Additional Migration / Governance Context\n${extraContext}\n` : ""}
## Strict Governance Rules (execute using memory_read, memory_write, memory_delete)
1. **Canonical Directory == Official Kind (ZERO misplaced files)**:
   - Every non-journal note MUST live in the exact folder for its \`kind\`:
     \`self\` -> \`self\`, \`person\` -> \`people\`, \`rule\` -> \`rules\`, \`setting\` -> \`settings\`, \`period\` -> \`periods\`, \`event\` -> \`events\`, \`project\` -> \`projects\`, \`knowledge\` -> \`knowledge\`.
   - Fix every note marked \`WRONG_DIR\` by updating it (passing its existing \`id\` and setting \`topic\` to the canonical folder!). Never leave events in \`people/\` or junk folders like \`preferences/\`, \`ai-tooling/\`, \`biological-query/\`, \`clothing/\`, \`language/\`.
2. **Clear Human-Readable Titles (Chinese, ZERO raw slugs)**:
   - Every note MUST have a concise, natural \`title\` in the user's language (Chinese for Chinese notes, e.g. \`舒国恒\`, \`父亲\`, \`十年老友\`, \`自研 Kestrel Agent\`, \`2026 年 9 月团建与饭局\`).
   - Fix every note marked \`NEEDS_HUMAN_TITLE\`. Never leave pinyin slugs (\`shuguoheng\`, \`anqi\`) or hyphenated English slugs (\`self-built-agent-design\`, \`lz-sept-2026-dinner-trip\`) as \`title\`.
3. **Cohesive \`self\` Core (target 3–6 cards total, NOT 20 scattered scraps)**:
   - Maintain crisp canonical cards: \`self/identity\`（身份与经历主线）, \`self/current\`（当下状态与近期计划，含工作/作息/健康近况）, \`self/inner\`（性格、思维方式与内在反思）, \`self/preferences\`（长期兴趣、工具与生活方式偏好）.
   - Absorb scattered valid traits/preferences (travel history, hardware/AI tool tastes, sleep/health patterns) into those canonical cards and delete the superseded micro-notes via \`memory_delete(mergedInto=...)\`.
4. **Pure \`person\` Cards (ONLY real people in \`people/\`)**:
   - One authoritative card per real person (e.g. 刘芷婼、安琪、父亲、母亲、舒国恒、李子敬、余芝君、十年老友、孙云超 等), with their real name as \`title\` and nicknames in \`aliases\`.
   - **Delete empty index stubs** (like \`parents\` that only points to father/mother) and stale unnamed stubs (like \`colleague-relationship\` already superseded by named cards).
5. **Ruthless Noise & Trivia Pruning**:
   - Delete one-off ephemeral queries and chitchat that are NOT durable cross-session memory: e.g. single cooking/biology/word-definition questions (airfryer frozen wontons, seminal fluid query, puxi-ist word lookup, one-day F1/Jensen Huang speculation, trivial clipboard/curl/UI test logs).
   - Absorb tiny 1-line emotional fragments (e.g. isolated 1-line self-doubt or passive-social prompts) into \`self/inner\` or delete if already captured in journals; keep \`events/\` strictly for genuinely significant dated milestones (each with \`when\`).
6. **Consolidate \`rules\`, \`projects\`, \`knowledge\`**:
   - Merge overlapping interaction rules into clear, well-titled \`rules/\` cards (always preserving verbatim user quotes, dates, and situational scope!).
   - Merge fragmented notes about the same project/tool into one crisp card per real active project (\`projects/\`) or durable technical reference (\`knowledge/\`).
   - Keep every note ≤2000 chars. Do NOT put \`when:<date>\` in \`tags\` when \`when\` already holds that date.
7. **Protocol**: Always call \`memory_read\` on existing notes (you may batch multiple IDs per call!) before updating them by \`id\`. Pass \`mergedInto\` when deleting merged duplicates. Finish with a concise summary of before/after counts by kind.`;

  return executeRoutineInSession({
    routine,
    trigger,
    prompt,
    inputSummary: `${nonJournal.length} memories inventoried${extraContext ? " (+ migration context)" : ""}`,
  });
}
