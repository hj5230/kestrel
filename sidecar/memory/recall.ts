// Zero-argument 5-channel recommender (`memory_recall`): ③ baseline > ② entity > ① context > ④ recent > ⑤ popular.
import type { AppSettings, ChatMessage, MemoryEntry, MemoryStats } from "../../shared/protocol";
import * as store from "../db";
import { allMemories } from "../memory";
import { recallMemory } from "../memory-retrieval";
import { currentJournalDescriptors } from "./dates";
import { escaped, noteHeader, tokens } from "./disclose";
import { tagVocabulary } from "./tags";

export type RecallChannel = "baseline" | "entity" | "context" | "recent" | "popular";

export interface ExposedRecord {
  channel: RecallChannel;
  at: number;
}

export interface RecallWindowState {
  exposed: Map<string, ExposedRecord>;
  opened: Set<string>;
  lastRecallAt: number;
}

export function createRecallWindowState(): RecallWindowState {
  return { exposed: new Map(), opened: new Set(), lastRecallAt: 0 };
}

/** Reconstructs per-compaction-window recall state from stored messages after a sidecar restart. */
export function hydrateRecallWindowState(messages: ChatMessage[], cutSeq: number): RecallWindowState {
  const state = createRecallWindowState();
  for (let i = Math.max(0, cutSeq); i < messages.length; i++) {
    const m = messages[i] as any;
    if (m?.role !== "toolResult") continue;
    if (m.toolName === "memory_recall" && m.details?.returnedByChannel) {
      const at = Number(m.details.at ?? m.timestamp ?? Date.now());
      state.lastRecallAt = Math.max(state.lastRecallAt, at);
      for (const [ch, ids] of Object.entries(m.details.returnedByChannel as Record<string, string[]>)) {
        for (const id of ids ?? []) {
          if (!state.exposed.has(id)) state.exposed.set(id, { channel: ch as RecallChannel, at });
        }
      }
    } else if (m.toolName === "memory_read" && Array.isArray(m.details?.ids)) {
      for (const id of m.details.ids) state.opened.add(id);
    }
  }
  return state;
}

interface Candidate {
  note: MemoryEntry;
  channel: RecallChannel;
  reason: string;
  rank: number;
}

const CHANNEL_PRIORITY: Record<RecallChannel, number> = { baseline: 5, entity: 4, context: 3, recent: 2, popular: 1 };

function messageText(m: ChatMessage): string {
  if (m.role === "user") return typeof m.content === "string" ? m.content : m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  if (m.role === "assistant") return m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return "";
}

function recentConversationText(messages: ChatMessage[]): string {
  const relevant = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const tail: string[] = [];
  let userTurns = 0;
  for (let i = relevant.length - 1; i >= 0 && userTurns < 3; i--) {
    const t = messageText(relevant[i]).trim();
    if (!t) continue;
    tail.unshift(`${relevant[i].role}: ${t.slice(0, 1800)}`);
    if (relevant[i].role === "user") userTurns++;
  }
  return tail.join("\n");
}

function isDormant(st: MemoryStats | undefined): boolean {
  return !!st && st.impressions >= 6 && st.opens === 0;
}

function entityMatches(all: MemoryEntry[], text: string): { candidates: Candidate[]; matchedNames: string[] } {
  const norm = text.normalize("NFKC").toLowerCase();
  const out: Candidate[] = [];
  const matchedNames: string[] = [];
  if (!norm.trim()) return { candidates: out, matchedNames };

  const entityCards = all.filter((m) => m.kind === "person" || m.kind === "setting" || m.kind === "project");
  for (const card of entityCards) {
    const terms = [card.name, ...card.aliases, ...card.tags.filter((t) => t.startsWith("person:")).map((t) => t.slice(7))];
    let hitTerm: string | null = null;
    for (const raw of terms) {
      const t = raw.normalize("NFKC").trim().toLowerCase();
      if (!t) continue;
      const isAscii = /^[a-z0-9_-]+$/.test(t);
      if (isAscii && t.length < 3) continue;
      if (!isAscii && t.length < 2) continue;
      if (norm.includes(t)) { hitTerm = raw; break; }
    }
    if (!hitTerm) continue;
    matchedNames.push(`${hitTerm}->${card.locator}`);
    out.push({ note: card, channel: "entity", reason: `对话提及「${hitTerm}」→ ${card.locator}`, rank: 100 });
    // Pull up to 2 most recent related event/period notes tagged with this person/entity
    const tagMatch = card.kind === "person" ? `person:${card.name.toLowerCase()}` : null;
    const related = all
      .filter((n) => n.id !== card.id && (n.kind === "event" || n.kind === "period") && (
        (tagMatch && n.tags.some((t) => t.toLowerCase() === tagMatch)) ||
        card.aliases.some((a) => n.tags.some((t) => t.toLowerCase() === `person:${a.toLowerCase()}`))
      ))
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
      .slice(0, 2);
    for (const rel of related) {
      out.push({ note: rel, channel: "entity", reason: `与「${hitTerm}」相关的近期记录`, rank: 50 });
    }
  }
  return { candidates: out, matchedNames };
}

export async function runMemoryRecall(opts: {
  settings: AppSettings;
  sessionId: string;
  recentMessages: ChatMessage[];
  windowState: RecallWindowState;
  readMemories: Map<string, string>;
  signal?: AbortSignal;
}): Promise<{ text: string; details: Record<string, unknown> }> {
  const t0 = performance.now();
  const { settings, sessionId, recentMessages, windowState, readMemories, signal } = opts;
  const all = allMemories();
  const byLocator = new Map(all.map((m) => [m.locator, m]));
  const statsMap = store.getMemoryStatsMap();
  const firstInWindow = windowState.exposed.size === 0 && windowState.lastRecallAt === 0;
  const now = Date.now();
  const journals = currentJournalDescriptors(now, settings.memoryDayStartHour);
  const queryText = recentConversationText(recentMessages);

  const candidates: Candidate[] = [];

  // Channel ③: Baseline (all rule notes + self/current, plus self/identity on first call)
  for (const m of all) {
    if (m.kind === "rule") {
      candidates.push({ note: m, channel: "baseline", reason: "相处边界与规则 (rule)", rank: m.modifiedAt });
    } else if (m.locator === "self/current" || (firstInWindow && m.locator === "self/identity")) {
      candidates.push({ note: m, channel: "baseline", reason: m.locator === "self/current" ? "用户当前现状 (self/current)" : "用户基础背景 (self/identity)", rank: m.locator === "self/current" ? 2 : 1 });
    }
  }

  // Channel ②: Entity hit
  const entity = entityMatches(all, queryText);
  candidates.push(...entity.candidates);

  // Channel ①: Context semantic (multi-channel + rerank, excluding journals)
  if (queryText.trim()) {
    try {
      const res = await recallMemory(settings, queryText.slice(-4000), { excludeKinds: ["journal"], limit: 6, signal });
      const aboveFloor = res.hits.filter((h) => h.score >= 0.05);
      const picked = aboveFloor.length ? aboveFloor : res.hits.slice(0, 3);
      for (const h of picked) {
        candidates.push({ note: h.note, channel: "context", reason: `语境相关 (score=${h.score.toFixed(2)})`, rank: h.score });
      }
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  }

  // Channel ④: Recent & current journals
  if (settings.memoryJournalBeta) {
    const jIds = [
      { id: journals.todayId, label: "今日日记" },
      { id: journals.yesterdayId, label: "昨日日记" },
      { id: byLocator.has(journals.week.id) ? journals.week.id : journals.prevWeek.id, label: byLocator.has(journals.week.id) ? "本周周记" : "上周周记" },
      { id: byLocator.has(journals.monthId) ? journals.monthId : journals.prevMonthId, label: byLocator.has(journals.monthId) ? "本月月记" : "上月月记" },
    ];
    for (const j of jIds) {
      const m = byLocator.get(j.id);
      if (m) candidates.push({ note: m, channel: "recent", reason: j.label, rank: now + 1000 });
    }
  }
  const sevenDaysAgo = now - 7 * 86_400_000;
  const recentNotes = all
    .filter((m) => m.kind !== "journal" && m.modifiedAt >= sevenDaysAgo && !isDormant(statsMap.get(m.id)))
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .slice(0, 4);
  for (const m of recentNotes) {
    candidates.push({ note: m, channel: "recent", reason: "近7天更新", rank: m.modifiedAt });
  }

  // Channel ⑤: Popular (Bayesian smoothed CTR, excluding zero-open / dormant)
  const popularNotes = all
    .filter((m) => m.kind !== "journal")
    .map((m) => {
      const st = statsMap.get(m.id);
      if (!st || st.opens === 0 || isDormant(st)) return null;
      const daysSinceOpen = Math.max(0, (now - st.lastOpenedAt) / 86_400_000);
      const decay = 1 / Math.sqrt(daysSinceOpen + 1);
      const ctr = (st.opens + 0.5) / (st.impressions + 3);
      return { m, st, score: ctr * decay };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  for (const p of popularNotes) {
    candidates.push({ note: p.m, channel: "popular", reason: `高频查阅 (${p.st.opens}/${p.st.impressions})`, rank: p.score });
  }

  // Merge by priority ③ > ② > ① > ④ > ⑤ and dedup against already-exposed IDs in this compaction window
  candidates.sort((a, b) => (CHANNEL_PRIORITY[b.channel] - CHANNEL_PRIORITY[a.channel]) || (b.rank - a.rank));
  const bestById = new Map<string, Candidate>();
  for (const c of candidates) {
    if (!bestById.has(c.note.id)) bestById.set(c.note.id, c);
  }
  let dedupSkippedCount = 0;
  const selected: Candidate[] = [];
  for (const c of bestById.values()) {
    if (windowState.exposed.has(c.note.id)) { dedupSkippedCount++; continue; }
    selected.push(c);
    if (selected.length >= 15) break;
  }

  // Governance & journal update notices since last recall
  const notices: string[] = [];
  if (windowState.lastRecallAt > 0) {
    const govEvents = store.listGovernanceEventsSince(windowState.lastRecallAt, 20);
    for (const ev of govEvents) {
      if (ev.action === "journal_updated" || windowState.exposed.has(ev.memoryId) || windowState.opened.has(ev.memoryId)) {
        notices.push(`- [${ev.action}] ${ev.locator}: ${ev.summary}`);
      }
    }
  }

  // Format output within ~3200 token budget
  const lines: string[] = ["<memory_recall>"];
  let used = tokens(lines[0]);
  const budget = 3200;
  const append = (line: string) => {
    const cost = tokens(line);
    if (used + cost > budget) return false;
    lines.push(line);
    used += cost;
    return true;
  };

  if (firstInWindow) {
    const vocab = tagVocabulary(all).filter((v) => v.values.length > 0);
    const vocabText = vocab.slice(0, 6).map((v) => `${v.dimension}: ${v.values.slice(0, 8).map((x) => `${x.value}(${x.count})`).join(", ")}`).join(" | ");
    append(`[Memory Overview] total=${all.length}${vocabText ? `\nTags: ${vocabText}` : ""}`);
    if (settings.memoryJournalBeta) {
      const jSummary = [
        `today=${journals.todayId}${byLocator.has(journals.todayId) ? ` (${byLocator.get(journals.todayId)!.description})` : " (empty)"}`,
        `yesterday=${journals.yesterdayId}${byLocator.has(journals.yesterdayId) ? ` (${byLocator.get(journals.yesterdayId)!.description})` : " (empty)"}`,
        `week=${journals.week.id} [${journals.week.header}]${byLocator.has(journals.week.id) ? ` (${byLocator.get(journals.week.id)!.description})` : " (empty)"}`,
        `month=${journals.monthId}${byLocator.has(journals.monthId) ? ` (${byLocator.get(journals.monthId)!.description})` : " (empty)"}`,
      ].join("\n");
      append(`[Current Journals]\n${jSummary}`);
    }
  }

  if (notices.length) {
    append(`[Updates since last recall]\n${notices.join("\n")}`);
  }

  const returnedByChannel: Record<string, string[]> = {};
  const returnedIds: string[] = [];
  let fullShown = 0;
  for (const item of selected) {
    const head = noteHeader(item.note, `via=${item.channel} (${escaped(item.reason)})`);
    const bodySnippet = item.note.content.length > 600 ? item.note.content.slice(0, 600) + "…" : item.note.content;
    const isFull = fullShown < 3;
    const block = isFull ? `<item>\n${head}\n${escaped(bodySnippet)}\n</item>` : `<title>${head}</title>`;
    if (!append(block)) break;
    if (isFull && item.note.content.length <= 600) readMemories.set(item.note.id, item.note.revision);
    if (isFull) fullShown++;
    returnedIds.push(item.note.id);
    returnedByChannel[item.channel] = [...(returnedByChannel[item.channel] ?? []), item.note.id];
    windowState.exposed.set(item.note.id, { channel: item.channel, at: now });
  }

  if (!returnedIds.length && !notices.length && !firstInWindow) {
    append("No new memories to surface since the last recall in this conversation.");
  }
  lines.push("</memory_recall>");
  windowState.lastRecallAt = now;
  store.recordImpressions(returnedIds, now);

  const ms = Math.round(performance.now() - t0);
  const details = { at: now, firstInWindow, returnedIds, returnedByChannel, dedupSkippedCount, noticesCount: notices.length, entityMatches: entity.matchedNames, estimatedTokens: used };
  store.recordMemoryEvent("recall", details, { sessionId, durationMs: ms });
  return { text: lines.join("\n"), details };
}
