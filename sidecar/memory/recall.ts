// Zero-argument multi-channel recommender (`memory_recall`):
// Past related sessions + ② entity > ① context (>= memoryMinScore, no 0-score filler) > ③ baseline > ④ recent > ⑤ popular.
import type { AppSettings, ChatMessage, MemoryEntry, MemoryStats } from "../../shared/protocol";
import * as store from "../db";
import { allMemories } from "../memory";
import { recallMemory } from "../memory-retrieval";
import { currentJournalDescriptors } from "./dates";
import { escaped, noteHeader, tokens } from "./disclose";
import { formatRecalledSession, listUnconsolidatedSessions, recallRelatedSessions } from "./session-recall";

export type RecallChannel = "session" | "baseline" | "entity" | "context" | "recent" | "popular";

export interface ExposedRecord { channel: RecallChannel; at: number }
export interface RecallWindowState { exposed: Map<string, ExposedRecord>; opened: Set<string>; lastRecallAt: number }
export const createRecallWindowState = (): RecallWindowState => ({ exposed: new Map(), opened: new Set(), lastRecallAt: 0 });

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
    } else if (m.toolName === "read_session" && typeof m.details?.sessionId === "string") {
      state.opened.add(`session:${m.details.sessionId}`);
    }
  }
  return state;
}

interface Candidate { note: MemoryEntry; channel: RecallChannel; reason: string; rank: number; expandFull?: boolean }
const CHANNEL_PRIORITY: Record<RecallChannel, number> = { session: 6, entity: 5, context: 4, baseline: 3, recent: 2, popular: 1 };
const TEMPORAL_RE = /今天|昨日|昨天|前天|本周|这周|上周|本月|这个月|最近|近况|刚才|日记|周记|月记|\b(today|yesterday|this week|last week|this month|recently|lately|journal)\b/i;
const isDormant = (st: MemoryStats | undefined) => !!st && st.impressions >= 6 && st.opens === 0;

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
      if ((isAscii && t.length < 3) || (!isAscii && t.length < 2)) continue;
      if (norm.includes(t)) { hitTerm = raw; break; }
    }
    if (!hitTerm) continue;
    matchedNames.push(`${hitTerm}->${card.locator}`);
    out.push({ note: card, channel: "entity", reason: `对话提及「${hitTerm}」→ ${card.locator}`, rank: 100, expandFull: true });
    const tagMatch = card.kind === "person" ? `person:${card.name.toLowerCase()}` : null;
    const related = all
      .filter((n) => n.id !== card.id && (n.kind === "event" || n.kind === "period") && (
        (tagMatch && n.tags.some((t) => t.toLowerCase() === tagMatch)) ||
        card.aliases.some((a) => n.tags.some((t) => t.toLowerCase() === `person:${a.toLowerCase()}`))
      ))
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
      .slice(0, 2);
    for (const rel of related) {
      out.push({ note: rel, channel: "entity", reason: `与「${hitTerm}」相关的近期记录`, rank: 50, expandFull: true });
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
  const hasQuery = queryText.trim().length > 0;
  const isTemporal = hasQuery && TEMPORAL_RE.test(queryText);
  const minScore = settings.memoryMinScore ?? 0.25;

  const candidates: Candidate[] = [];

  // Run semantic note recall and related-session recall concurrently.
  const [contextRes, sessionRes] = await Promise.all([
    hasQuery
      ? recallMemory(settings, queryText.slice(-4000), { limit: 10, signal }).catch((e) => {
          if (signal?.aborted) throw e;
          return null;
        })
      : Promise.resolve(null),
    hasQuery ? recallRelatedSessions({ settings, sessionId, queryText, windowState, signal }) : Promise.resolve({ groups: [], dedupSkipped: 0 }),
  ]);

  // Channel ②: Entity hit (highest priority among notes)
  const entity = entityMatches(all, queryText);
  candidates.push(...entity.candidates);

  // Channel ①: Context semantic — strict `minScore` threshold, NO 0-score filler when nothing matches!
  if (contextRes) {
    for (const h of contextRes.hits) {
      if (h.score < minScore) continue;
      candidates.push({ note: h.note, channel: "context", reason: `语境相关 (score=${h.score.toFixed(2)})`, rank: h.score, expandFull: true });
    }
  }

  // Channel ③: Baseline (rule notes + self/current, plus self/identity on first call; compact titles unless also matched above)
  for (const m of all) {
    if (m.kind === "rule") {
      candidates.push({ note: m, channel: "baseline", reason: "相处边界与规则 (rule)", rank: m.modifiedAt, expandFull: !hasQuery });
    } else if (m.locator === "self/current" || (firstInWindow && m.locator === "self/identity")) {
      candidates.push({
        note: m,
        channel: "baseline",
        reason: m.locator === "self/current" ? "用户当前现状 (self/current)" : "用户基础背景 (self/identity)",
        rank: m.locator === "self/current" ? 2 : 1,
        expandFull: !hasQuery,
      });
    }
  }

  // Channel ④ & ⑤: Recent / Journals / Popular — only populate unconditionally when browsing with empty query
  // (or surface today's journal when the user explicitly asks a temporal/recent question). Never dump unrelated
  // personal events or 4 duplicate journals into an unrelated technical/topical query.
  if (settings.memoryJournalBeta && (!hasQuery || isTemporal)) {
    const todayNote = byLocator.get(journals.todayId);
    if (todayNote) candidates.push({ note: todayNote, channel: "recent", reason: "今日日记", rank: now + 1000, expandFull: isTemporal });
    if (!hasQuery) {
      for (const j of [
        { id: journals.yesterdayId, label: "昨日日记" },
        { id: byLocator.has(journals.week.id) ? journals.week.id : journals.prevWeek.id, label: "周记" },
        { id: byLocator.has(journals.monthId) ? journals.monthId : journals.prevMonthId, label: "月记" },
      ]) {
        const m = byLocator.get(j.id);
        if (m) candidates.push({ note: m, channel: "recent", reason: j.label, rank: now + 500 });
      }
    }
  }
  if (!hasQuery) {
    const sevenDaysAgo = now - 7 * 86_400_000;
    for (const m of all
      .filter((n) => n.kind !== "journal" && n.modifiedAt >= sevenDaysAgo && !isDormant(statsMap.get(n.id)))
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
      .slice(0, 4)) {
      candidates.push({ note: m, channel: "recent", reason: "近7天更新", rank: m.modifiedAt });
    }
    for (const p of all
      .filter((n) => n.kind !== "journal")
      .map((m) => {
        const st = statsMap.get(m.id);
        if (!st || st.opens === 0 || isDormant(st)) return null;
        const daysSinceOpen = Math.max(0, (now - st.lastOpenedAt) / 86_400_000);
        return { m, st, score: ((st.opens + 0.5) / (st.impressions + 3)) / Math.sqrt(daysSinceOpen + 1) };
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)) {
      candidates.push({ note: p.m, channel: "popular", reason: `高频查阅 (${p.st.opens}/${p.st.impressions})`, rank: p.score });
    }
  }

  // Merge by priority ② > ① > ③ > ④ > ⑤ and dedup against already-exposed IDs in this compaction window
  candidates.sort((a, b) => (CHANNEL_PRIORITY[b.channel] - CHANNEL_PRIORITY[a.channel]) || (b.rank - a.rank));
  const bestById = new Map<string, Candidate>();
  for (const c of candidates) if (!bestById.has(c.note.id)) bestById.set(c.note.id, c);

  let dedupSkippedCount = sessionRes.dedupSkipped;
  const selected: Candidate[] = [];
  for (const c of bestById.values()) {
    if (windowState.exposed.has(c.note.id)) { dedupSkippedCount++; continue; }
    selected.push(c);
    if (selected.length >= 15) break;
  }

  const notices: string[] = [];
  if (windowState.lastRecallAt > 0) {
    for (const ev of store.listGovernanceEventsSince(windowState.lastRecallAt, 20)) {
      if (ev.action === "journal_updated" || windowState.exposed.has(ev.memoryId) || windowState.opened.has(ev.memoryId)) {
        notices.push(`- [${ev.action}] ${ev.locator}: ${ev.summary}`);
      }
    }
  }

  const lines: string[] = ["<memory_recall>"];
  let used = tokens(lines[0]);
  const budget = 3400;
  const append = (line: string) => {
    const cost = tokens(line);
    if (used + cost > budget) return false;
    lines.push(line);
    used += cost;
    return true;
  };

  if (firstInWindow) {
    append(`[Memory Overview] total=${all.length}`);
    if (settings.memoryJournalBeta) {
      const pending = listUnconsolidatedSessions(sessionId, now, 4);
      const jLocators = [
        `today=${journals.todayId}${(!hasQuery || isTemporal) && byLocator.has(journals.todayId) ? ` (${byLocator.get(journals.todayId)!.description})` : byLocator.has(journals.todayId) ? "" : " (empty)"}`,
        `yesterday=${journals.yesterdayId}${!byLocator.has(journals.yesterdayId) ? " (empty)" : ""}`,
        `week=${journals.week.id}`,
        `month=${journals.monthId}`,
      ].join(" | ");
      const pendingLine = pending.length
        ? `\nunconsolidated_recent_sessions: ${pending.map((s) => `${s.id} "${escaped(s.title)}"`).join(", ")}`
        : "";
      append(`[Current Journals] ${jLocators}${pendingLine}`);
    }
  }

  if (notices.length) append(`[Updates since last recall]\n${notices.join("\n")}`);

  const returnedByChannel: Record<string, string[]> = {};
  const returnedNoteIds: string[] = [];
  const returnedSessionIds: string[] = [];

  if (sessionRes.groups.length) {
    append("[Related Past Sessions] (call read_session(session_id) for full verbatim context)");
    for (const g of sessionRes.groups) {
      if (!append(formatRecalledSession(g))) break;
      const key = `session:${g.sessionId}`;
      returnedSessionIds.push(g.sessionId);
      returnedByChannel.session = [...(returnedByChannel.session ?? []), key];
      windowState.exposed.set(key, { channel: "session", at: now });
    }
  }

  let fullShown = 0;
  for (const item of selected) {
    const head = noteHeader(item.note, `via=${item.channel} (${escaped(item.reason)})`);
    const bodySnippet = item.note.content.length > 600 ? item.note.content.slice(0, 600) + "…" : item.note.content;
    const isFull = !!item.expandFull && fullShown < 3;
    const block = isFull ? `<item>\n${head}\n${escaped(bodySnippet)}\n</item>` : `<title>${head}</title>`;
    if (!append(block)) break;
    if (isFull && item.note.content.length <= 600) readMemories.set(item.note.id, item.note.revision);
    if (isFull) fullShown++;
    returnedNoteIds.push(item.note.id);
    returnedByChannel[item.channel] = [...(returnedByChannel[item.channel] ?? []), item.note.id];
    windowState.exposed.set(item.note.id, { channel: item.channel, at: now });
  }

  if (!returnedNoteIds.length && !returnedSessionIds.length && !notices.length && !firstInWindow) {
    append("No new memories or related past sessions to surface since the last recall in this conversation.");
  }
  lines.push("</memory_recall>");
  windowState.lastRecallAt = now;
  store.recordImpressions(returnedNoteIds, now);

  const details = {
    at: now, firstInWindow, returnedIds: returnedNoteIds, returnedSessions: returnedSessionIds,
    returnedByChannel, dedupSkippedCount, noticesCount: notices.length, entityMatches: entity.matchedNames, estimatedTokens: used,
  };
  store.recordMemoryEvent("recall", details, { sessionId, durationMs: Math.round(performance.now() - t0) });
  return { text: lines.join("\n"), details };
}
