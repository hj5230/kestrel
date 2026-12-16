// Cascading Journal Routine: finalize yesterday (if crossed 4:00 AM) -> today -> this week -> this month + backfill missed memories.
import type { ChatMessage, RoutineInfo, RoutineRunInfo } from "../../shared/protocol";
import * as store from "../db";
import { emit } from "../hub";
import { allMemories, getMemory } from "../memory";
import { currentJournalDescriptors } from "../memory/dates";
import { executeRoutineInSession } from "./runner";
import { finishRoutineRun, insertRoutineRun, updateRoutine } from "./store";

function extractCleanText(m: ChatMessage): string {
  if (m.role === "user") {
    return typeof m.content === "string" ? m.content : m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  }
  if (m.role === "assistant") {
    return m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  }
  return "";
}

function collectRecentMainTranscripts(sinceMs: number, maxChars = 55000): { text: string; messageCount: number; sessionCount: number } {
  const rows = store.db
    .query(
      `SELECT m.session_id, s.title, m.seq, m.role, m.data, m.created_at
       FROM messages m JOIN sessions s ON s.id = m.session_id
       WHERE s.kind = 'main' AND m.role IN ('user', 'assistant') AND m.created_at > ?
       ORDER BY m.created_at ASC`,
    )
    .all(sinceMs) as { session_id: string; title: string; seq: number; role: string; data: string; created_at: number }[];

  const bySession = new Map<string, { title: string; lines: string[] }>();
  let msgCount = 0;
  for (const r of rows) {
    let parsed: ChatMessage;
    try { parsed = JSON.parse(r.data); } catch { continue; }
    const txt = extractCleanText(parsed).trim();
    if (!txt) continue;
    msgCount++;
    const entry = bySession.get(r.session_id) ?? { title: r.title || "untitled", lines: [] };
    const ts = new Date(r.created_at).toLocaleString("sv-SE").slice(0, 16);
    entry.lines.push(`[${ts} ${r.role}#${r.seq}] ${txt.slice(0, 1600)}`);
    bySession.set(r.session_id, entry);
  }
  const blocks: string[] = [];
  for (const [sid, info] of bySession) {
    blocks.push(`### Session ${sid} ("${info.title}")\n${info.lines.join("\n")}`);
  }
  let joined = blocks.join("\n\n");
  if (joined.length > maxChars) joined = `...(earlier messages truncated)...\n\n${joined.slice(-maxChars)}`;
  return { text: joined, messageCount: msgCount, sessionCount: bySession.size };
}

export async function runJournalRoutine(routine: RoutineInfo, trigger: RoutineRunInfo["trigger"]): Promise<RoutineRunInfo> {
  const settings = store.getSettings();
  const now = Date.now();
  const state = (routine.state ?? {}) as { lastCursorAt?: number; lastDayId?: string };
  const sinceMs = typeof state.lastCursorAt === "number" ? state.lastCursorAt : now - 7 * 86_400_000;
  const desc = currentJournalDescriptors(now, settings.memoryDayStartHour);

  const transcripts = collectRecentMainTranscripts(sinceMs);
  const recentMems = allMemories().filter((m) => m.kind !== "journal" && m.modifiedAt > sinceMs);
  const crossedDay = !!state.lastDayId && state.lastDayId !== desc.todayId;
  const missingCurrentDay = !getMemory(desc.todayId);

  if (transcripts.messageCount === 0 && recentMems.length === 0 && !crossedDay && !missingCurrentDay) {
    const runId = `run_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    insertRoutineRun({ id: runId, routineId: routine.id, sessionId: routine.sessionId, trigger, inputSummary: "0 new messages, 0 new memories" });
    const skipped = finishRoutineRun(runId, { status: "skipped", skippedReason: "no_new_input" });
    updateRoutine(routine.id, { lastRunAt: now });
    store.recordMemoryEvent("routine_run", { routineId: routine.id, trigger, status: "skipped", skippedReason: "no_new_input" });
    emit({ type: "routines_updated" });
    return skipped;
  }

  const readOpt = (locator: string) => {
    const m = getMemory(locator);
    return m ? `Existing ${locator} (id=${m.id}):\nDescription: ${m.description}\n${m.content}` : `Existing ${locator}: (not created yet)`;
  };

  const monthDayNotes = allMemories()
    .filter((m) => m.kind === "journal" && m.locator.startsWith(`journal/day/${desc.monthYm}-`))
    .sort((a, b) => a.locator.localeCompare(b.locator))
    .map((m) => `- ${m.locator}: ${m.description}\n  ${m.content.slice(0, 500)}`)
    .join("\n");

  const weekDayNotes = desc.week.dayIds
    .map((id) => getMemory(id))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => `- ${m.locator}: ${m.description}\n  ${m.content.slice(0, 600)}`)
    .join("\n");

  const memLines = recentMems.slice(0, 30).map((m) => `- ${m.locator} [${m.kind}] (${m.description})`).join("\n");

  const prompt = `Run the cascading Memory Journal routine now.

## Harness-Computed Period IDs (do NOT recalculate week numbers yourself)
- Today (day): \`${desc.todayId}\` (topic="journal/day", name="${desc.todayYmd}")
- Yesterday (day): \`${desc.yesterdayId}\` (topic="journal/day", name="${desc.yesterdayYmd}")${crossedDay ? " [DAY CROSSED — finalize if needed]" : ""}
- Current Week: \`${desc.week.id}\` (topic="journal/week", name="${desc.week.mondayYmd}") — MUST start description with: \`${desc.week.header}\`
- Current Month: \`${desc.monthId}\` (topic="journal/month", name="${desc.monthYm}")

## Existing Current Journals
${readOpt(desc.yesterdayId)}

${readOpt(desc.todayId)}

${readOpt(desc.week.id)}

${readOpt(desc.monthId)}

## Existing Day Journals in Current Week
${weekDayNotes || "(none yet)"}

## Existing Day Journals in Current Month
${monthDayNotes || "(none yet)"}

## New Main Conversations Since ${new Date(sinceMs).toISOString()} (${transcripts.messageCount} msgs across ${transcripts.sessionCount} sessions)
${transcripts.text || "(none)"}

## Recently Created/Updated Non-Journal Memories (${recentMems.length})
${memLines || "(none)"}

## Instructions
1. Remember: before updating ANY existing memory id with \`memory_write\`, call \`memory_read\` on its id first so its revision is loaded.
2. ${crossedDay ? `Finalize \`${desc.yesterdayId}\` if new late messages belonged to it.` : "If yesterday has no updates, leave it untouched."}
3. Create or rolling-update \`${desc.todayId}\` (kind="journal", concise description <200 chars summarizing today's key events/topics/mood, structured body <=3000 chars).
4. Create or rolling-update \`${desc.week.id}\` from this week's day journals (kind="journal", description MUST start with \`${desc.week.header}\`).
5. Create or rolling-update \`${desc.monthId}\` DIRECTLY from this month's day journals (kind="journal", concise description <200 chars).
6. Backfill any important durable facts, people, events, projects, or interaction rules from the new conversations that are missing from normal memories (strictly following the 9 official kinds, dim:value tags, and <=2000 char limit). Skip trivial one-off debugging noise.
7. Reply with a concise summary of what you wrote/updated.`;

  return executeRoutineInSession({
    routine,
    trigger,
    prompt,
    inputSummary: `${transcripts.messageCount} msgs (${transcripts.sessionCount} sessions), ${recentMems.length} recent memories`,
    onSuccess: () => {
      updateRoutine(routine.id, { state: { lastCursorAt: now, lastDayId: desc.todayId } });
    },
  });
}
