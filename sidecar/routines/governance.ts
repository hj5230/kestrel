// Nightly / Manual Memory Governance Routine: enforce canonical self/person/setting/project cards,
// split oversized notes, normalize tags & kinds, preserve rule provenance, and trash junk.
import type { RoutineInfo, RoutineRunInfo } from "../../shared/protocol";
import * as store from "../db";
import { allMemories } from "../memory";
import { loadTagSchema } from "../memory/tags";
import { executeRoutineInSession } from "./runner";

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
      const flags = [
        m.content.length > 2000 ? `OVERSIZED(${m.content.length}ch)` : `${m.content.length}ch`,
        st ? `imp=${st.impressions}/open=${st.opens}` : "",
        m.aliases.length ? `aliases=[${m.aliases.join(",")}]` : "",
        m.tags.length ? `tags=[${m.tags.join(",")}]` : "",
        m.when ? `when=${m.when}` : "",
      ].filter(Boolean).join(" ");
      return `- ${m.id} | ${m.locator} | [${m.kind}] | ${flags} | ${m.description}`;
    })
    .join("\n");

  const prompt = `Run the Memory Governance routine now.

## Registered Tag Dimensions
${schema}

## Recent Journals
${recentJournals || "(none)"}

## Current Non-Journal Memory Inventory (${nonJournal.length} notes)
${inventory || "(empty)"}
${extraContext ? `\n## Additional Migration / Governance Context\n${extraContext}\n` : ""}
## Governance Rules (execute cleanly using memory_read, memory_write, memory_delete)
1. **Canonical \`self\` cards**: Ensure \`self/identity\` (background/education/career), \`self/current\` (current work/life/mood/priorities, synced with latest journals), and \`self/inner\` (personality/values/self-perception) all exist, are up-to-date, and are each ≤2000 chars.
2. **Canonical \`person\`, \`setting\`, \`project\` cards**: One authoritative card per entity. Merge duplicate cards into one canonical card (preserve all aliases such as nicknames like "老姐" on \`person\` cards, and keep evidence). Redundancy with \`event\`/\`journal\` notes is fine and expected!
3. **Strict \`kind\` & \`tags\` hygiene**: Fix misclassified notes (e.g. interaction boundaries must be \`kind="rule"\`, not \`self\` or \`knowledge\`; life stages are \`period\`; dated incidents are \`event\` with \`when\`; tech notes are \`knowledge\`). Use normalized \`dim:value\` tags (\`person:...\`, \`topic:...\`, \`when:...\`).
4. **Length & clarity**: Split any OVERSIZED (>2000 chars) note into a concise canonical card + separate dated \`event\`/\`period\`/\`knowledge\` notes.
5. **\`rule\` notes**: Preserve verbatim user quotes, dates, and situational context; when boundaries evolve or conflict, document the evolution rather than silently overwriting.
6. **Trash noise**: Delete obvious one-off junk (e.g. UI test prompts like \`longer-output-request\`, duplicate temporary curl checks) with \`memory_delete\`. When merging note A into B, pass \`mergedInto: B\` to \`memory_delete\`.
7. Remember: always call \`memory_read\` on an existing note before calling \`memory_write\` to update it by \`id\`. Work systematically and finish with a concise summary of all changes made.`;

  return executeRoutineInSession({
    routine,
    trigger,
    prompt,
    inputSummary: `${nonJournal.length} memories inventoried${extraContext ? " (+ migration context)" : ""}`,
  });
}
