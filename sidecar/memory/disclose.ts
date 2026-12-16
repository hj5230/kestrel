// Clean formatting & token estimation for memory_search and memory_recall outputs (no raw SHA revisions).
import type { MemoryEntry } from "../../shared/protocol";
import type { MemoryRecall } from "../memory-retrieval";

export const escaped = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Realistic token estimate: ~0.75 tokens per CJK char, ~0.3 per ASCII char. */
export const tokens = (text: string) => Math.ceil([...text].reduce((n, c) => n + (c.codePointAt(0)! >= 0x3000 ? 0.75 : 0.3), 0));

export function noteHeader(m: MemoryEntry, extra?: string): string {
  const parts = [
    m.id,
    escaped(m.locator),
    ...(m.title && m.title !== m.name ? [escaped(m.title)] : []),
    `[${m.kind}]`,
    ...(m.when ? [`when=${escaped(m.when)}`] : []),
    ...(m.tags.length ? [`tags=${escaped(m.tags.join(","))}`] : []),
    escaped(m.description),
    `edited ${new Date(m.modifiedAt).toISOString().slice(0, 10)}`,
    ...(extra ? [extra] : []),
  ];
  return parts.join(" | ");
}

/** Formats memory_search hits with explicit scores and NO hard zero-result cutoff. */
export function discloseSearchResults(
  recall: MemoryRecall,
  read: Map<string, string>,
  opts: { budget?: number; fallbackUsed?: boolean } = {},
): string {
  const budget = opts.budget ?? 3600;
  const lines = [
    `<memory_search_results count="${recall.hits.length}"${opts.fallbackUsed ? ' mode="lexical-fallback"' : ""}>`,
  ];
  let used = tokens(lines[0]);
  const append = (line: string) => {
    const cost = tokens(line);
    if (used + cost > budget) return false;
    lines.push(line);
    used += cost;
    return true;
  };
  let full = 0;
  for (const { note: m, score } of recall.hits) {
    const scoreTag = `score=${score.toFixed(2)}`;
    const head = noteHeader(m, scoreTag);
    if (full < 2 && append(`<note>\n${head}\n${escaped(m.content)}\n</note>`)) {
      full++;
      read.set(m.id, m.revision);
    } else if (!append(`<title>${head}</title>`)) {
      break;
    }
  }
  if (!recall.hits.length) {
    lines.push("No memories matched this query/filter.");
  }
  lines.push("</memory_search_results>");
  return lines.join("\n");
}

/** Back-compat wrapper for tests/callers expecting discloseMemory. */
export function discloseMemory(recall: MemoryRecall, _minScore: number, read: Map<string, string>, budget = 3600): string {
  return discloseSearchResults(recall, read, { budget });
}
