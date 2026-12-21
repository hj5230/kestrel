// A session's messages and compactions, and the full-text index that search runs on.
import type { ChatMessage, CompactionInfo, SearchHit, StoredMessage } from "../../shared/protocol";
import { db } from "./connection";

export function searchableText(m: ChatMessage): string {
  if (m.role === "user") {
    return typeof m.content === "string" ? m.content : m.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
  }
  if (m.role === "assistant") {
    return m.content
      .map((c) => (c.type === "text" ? c.text : c.type === "toolCall" ? `${c.name} ${JSON.stringify(c.arguments).slice(0, 400)}` : ""))
      .join("\n");
  }
  return "";
}

export function loadMessages(sessionId: string): StoredMessage[] {
  return (db.query("SELECT seq, data FROM messages WHERE session_id = ? ORDER BY seq").all(sessionId) as any[]).map((r) => ({
    seq: r.seq,
    message: JSON.parse(r.data),
  }));
}

const toStored = (r: any): StoredMessage => ({ seq: r.seq, message: JSON.parse(r.data) });

/** Messages after `seq`, oldest first. */
export function loadMessagesAfter(sessionId: string, seq: number): StoredMessage[] {
  return (db.query("SELECT seq, data FROM messages WHERE session_id = ? AND seq > ? ORDER BY seq").all(sessionId, seq) as any[]).map(toStored);
}

/** The last `limit` messages before `beforeSeq` (or the end), oldest first, and whether anything older exists. */
export function loadMessagesPage(sessionId: string, limit: number, beforeSeq = Number.MAX_SAFE_INTEGER): { messages: StoredMessage[]; hasOlder: boolean } {
  const rows = db.query("SELECT seq, data FROM messages WHERE session_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?").all(sessionId, beforeSeq, limit) as any[];
  const messages = rows.reverse().map(toStored);
  const first = messages[0]?.seq ?? beforeSeq;
  const older = db.query("SELECT 1 FROM messages WHERE session_id = ? AND seq < ? LIMIT 1").get(sessionId, first);
  return { messages, hasOlder: !!older };
}

/** Whether a client's copy up to `seq` still matches: the same message there (history is only ever cut and appended,
 *  so an unchanged message means an unchanged history before it), and, when given, the same number of messages. */
export function prefixMatches(sessionId: string, seq: number, timestamp: number, count?: number): boolean {
  const row = db.query("SELECT data FROM messages WHERE session_id = ? AND seq = ?").get(sessionId, seq) as { data: string } | null;
  if (!row) return false;
  try {
    if (JSON.parse(row.data).timestamp !== timestamp) return false;
  } catch {
    return false;
  }
  if (count === undefined) return true;
  const n = db.query("SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND seq <= ?").get(sessionId, seq) as { n: number };
  return n.n === count;
}

export function loadMessage(sessionId: string, seq: number): StoredMessage | null {
  const row = db.query("SELECT seq, data FROM messages WHERE session_id = ? AND seq = ?").get(sessionId, seq);
  return row ? toStored(row) : null;
}

export function loadToolResult(sessionId: string, toolCallId: string): StoredMessage | null {
  const row = db
    .query("SELECT seq, data FROM messages WHERE session_id = ? AND role = 'toolResult' AND json_extract(data, '$.toolCallId') = ? ORDER BY seq DESC LIMIT 1")
    .get(sessionId, toolCallId);
  return row ? toStored(row) : null;
}

export function appendMessage(sessionId: string, message: ChatMessage, memoryEpoch?: string): StoredMessage {
  const row = db.query("SELECT COALESCE(MAX(seq), -1) + 1 AS next FROM messages WHERE session_id = ?").get(sessionId) as { next: number };
  const seq = row.next;
  db.transaction(() => {
    db.run("INSERT INTO messages (session_id, seq, role, data, created_at) VALUES (?, ?, ?, ?, ?)", [
      sessionId,
      seq,
      message.role,
      JSON.stringify(message),
      Date.now(),
    ]);
    const text = searchableText(message).trim();
    if (text) db.run("INSERT INTO messages_fts (text, session_id, seq, role) VALUES (?, ?, ?, ?)", [text, sessionId, seq, message.role]);
    db.run("UPDATE sessions SET updated_at = ? WHERE id = ?", [Date.now(), sessionId]);
    if (message.role === "user" && memoryEpoch !== undefined) {
      db.run("INSERT INTO memory_jobs (id, session_id, seq, message, epoch, created_at) VALUES (?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), sessionId, seq, JSON.stringify(message), memoryEpoch, Date.now()]);
    }
  })();
  return { seq, message };
}

export function truncateMessages(sessionId: string, fromSeq: number) {
  db.transaction(() => {
    db.run("DELETE FROM memory_jobs WHERE session_id = ? AND seq >= ?", [sessionId, fromSeq]);
    db.run("DELETE FROM messages WHERE session_id = ? AND seq >= ?", [sessionId, fromSeq]);
    db.run("DELETE FROM messages_fts WHERE session_id = ? AND seq >= ?", [sessionId, fromSeq]);
    db.run("DELETE FROM compactions WHERE session_id = ? AND cut_seq >= ?", [sessionId, fromSeq]);
  })();
}

export function copyMessages(fromSession: string, toSession: string, uptoSeq: number) {
  db.transaction(() => {
    db.run(
      `INSERT INTO messages (session_id, seq, role, data, created_at)
       SELECT ?, seq, role, data, created_at FROM messages WHERE session_id = ? AND seq <= ?`,
      [toSession, fromSession, uptoSeq],
    );
    db.run(
      `INSERT INTO messages_fts (text, session_id, seq, role)
       SELECT text, ?, seq, role FROM messages_fts WHERE session_id = ? AND CAST(seq AS INTEGER) <= ?`,
      [toSession, fromSession, uptoSeq],
    );
    db.run(
      `INSERT INTO compactions (session_id, cut_seq, summary, tokens_before, auto, created_at)
       SELECT ?, cut_seq, summary, tokens_before, auto, created_at FROM compactions WHERE session_id = ? AND cut_seq <= ?`,
      [toSession, fromSession, uptoSeq],
    );
  })();
}

export function rewriteSessionPathPrefix(sessionId: string, fromPrefix: string, toPrefix: string) {
  db.transaction(() => {
    db.run("UPDATE messages SET data = REPLACE(data, ?, ?) WHERE session_id = ?", [fromPrefix, toPrefix, sessionId]);
    db.run("UPDATE messages_fts SET text = REPLACE(text, ?, ?) WHERE session_id = ?", [fromPrefix, toPrefix, sessionId]);
    // The summary quotes attachment paths too, so a fork has to retarget it or it keeps pointing at the source session.
    db.run("UPDATE compactions SET summary = REPLACE(summary, ?, ?) WHERE session_id = ?", [fromPrefix, toPrefix, sessionId]);
  })();
}

export const rowToCompaction = (r: any): CompactionInfo => ({
  id: r.id,
  cutSeq: r.cut_seq,
  summary: r.summary,
  tokensBefore: r.tokens_before,
  createdAt: r.created_at,
  auto: !!r.auto,
});

export function listCompactions(sessionId: string): CompactionInfo[] {
  return db.query("SELECT * FROM compactions WHERE session_id = ? ORDER BY cut_seq").all(sessionId).map(rowToCompaction);
}

export function addCompaction(sessionId: string, cutSeq: number, summary: string, tokensBefore: number, auto: boolean): CompactionInfo {
  const now = Date.now();
  const res = db.run("INSERT INTO compactions (session_id, cut_seq, summary, tokens_before, auto, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
    sessionId,
    cutSeq,
    summary,
    tokensBefore,
    auto ? 1 : 0,
    now,
  ]);
  return { id: Number(res.lastInsertRowid), cutSeq, summary, tokensBefore, auto, createdAt: now };
}

function extractNaturalTrigrams(q: string): string[] {
  const norm = q.normalize("NFKC").toLowerCase();
  const out = new Set<string>();
  const runs = norm.match(/[a-z0-9_-]{3,}|[\p{Script=Han}]{3,}/gu) ?? [];
  for (const run of runs) {
    if (/\p{Script=Han}/u.test(run)) {
      const chars = [...run];
      for (let i = 0; i <= chars.length - 3; i++) {
        out.add(chars.slice(i, i + 3).join(""));
        if (out.size >= 24) return [...out];
      }
    } else {
      out.add(run);
      if (out.size >= 24) return [...out];
    }
  }
  return [...out];
}

function extractShortKeywords(q: string): string[] {
  const norm = q.normalize("NFKC").toLowerCase();
  const tokens = norm.match(/[a-z0-9_-]{2,}|[\p{Script=Han}]{2,}/gu) ?? [];
  const out = new Set<string>();
  for (const tok of tokens) {
    if (/\p{Script=Han}/u.test(tok) && [...tok].length > 2) {
      const chars = [...tok];
      for (let i = 0; i <= chars.length - 2; i++) {
        out.add(chars.slice(i, i + 2).join(""));
        if (out.size >= 16) return [...out];
      }
    } else {
      out.add(tok);
      if (out.size >= 16) return [...out];
    }
  }
  return [...out];
}

export function searchMessages(query: string, limit = 30, excludeSession?: string, opts?: { natural?: boolean }): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const excl = excludeSession ?? "";

  if (opts?.natural) {
    const rows: SearchHit[] = [];
    const seenMsg = new Set<string>();
    const trigrams = extractNaturalTrigrams(q);
    if (trigrams.length) {
      const match = trigrams.map((t) => `"${t.replace(/"/g, '""')}"`).join(" OR ");
      const ftsRows = db
        .query(
          `SELECT f.session_id sessionId, CAST(f.seq AS INTEGER) seq, f.role role,
             snippet(messages_fts, 0, '«', '»', '…', 24) snippet, s.title title, s.updated_at updatedAt
           FROM messages_fts f JOIN sessions s ON s.id = f.session_id
           WHERE messages_fts MATCH ? AND s.kind = 'main' AND f.session_id != ?
           ORDER BY bm25(messages_fts) LIMIT ?`,
        )
        .all(match, excl, limit) as SearchHit[];
      for (const r of ftsRows) {
        seenMsg.add(`${r.sessionId}:${r.seq}`);
        rows.push(r);
      }
    }
    // Supplement with 2+ char keyword overlap across recent main sessions (catches 2-char domain terms like "F1", "25", "白胎").
    const kws = extractShortKeywords(q);
    if (kws.length) {
      const recent = db
        .query(
          `SELECT f.session_id sessionId, CAST(f.seq AS INTEGER) seq, f.role role, f.text text, s.title title, s.updated_at updatedAt
           FROM messages_fts f JOIN sessions s ON s.id = f.session_id
           WHERE s.kind = 'main' AND f.session_id != ?
           ORDER BY s.updated_at DESC LIMIT 180`,
        )
        .all(excl) as (SearchHit & { text: string })[];
      const scored = recent
        .map((r) => {
          const hay = `${r.title ?? ""}\n${r.text}`.normalize("NFKC").toLowerCase();
          const hits = kws.reduce((n, kw) => n + (hay.includes(kw) ? 1 : 0), 0);
          return { r, hits };
        })
        .filter((x) => x.hits >= Math.min(2, kws.length))
        .sort((a, b) => b.hits - a.hits || b.r.updatedAt - a.r.updatedAt)
        .slice(0, limit);
      for (const { r } of scored) {
        const key = `${r.sessionId}:${r.seq}`;
        if (seenMsg.has(key)) continue;
        seenMsg.add(key);
        rows.push({ sessionId: r.sessionId, seq: r.seq, role: r.role, snippet: r.text.slice(0, 180), title: r.title, updatedAt: r.updatedAt });
      }
    }
    return rows.slice(0, limit);
  }

  const parts = q.split(/\s+/).filter(Boolean);
  const longParts = parts.filter((t) => [...t].length >= 3);
  const shortParts = parts.filter((t) => [...t].length < 3);
  let rows: any[];
  if (longParts.length) {
    const match = longParts.map((t) => `"${t.replace(/"/g, '""')}"`).join(" AND ");
    const shortClause = shortParts.map(() => " AND instr(lower(f.text), lower(?)) > 0").join("");
    rows = db
      .query(
        `SELECT f.session_id sessionId, CAST(f.seq AS INTEGER) seq, f.role role,
           snippet(messages_fts, 0, '«', '»', '…', 24) snippet, s.title title, s.updated_at updatedAt
         FROM messages_fts f JOIN sessions s ON s.id = f.session_id
         WHERE messages_fts MATCH ?${shortClause} AND s.kind = 'main' AND f.session_id != ?
         ORDER BY s.updated_at DESC LIMIT ?`,
      )
      .all(match, ...shortParts, excl, limit);
  } else {
    const first = parts[0] ?? q;
    const clause = parts.map(() => "instr(lower(f.text), lower(?)) > 0").join(" AND ");
    rows = db
      .query(
        `SELECT f.session_id sessionId, CAST(f.seq AS INTEGER) seq, f.role role, substr(f.text, max(1, instr(lower(f.text), lower(?)) - 40), 120) snippet,
           s.title title, s.updated_at updatedAt
         FROM messages_fts f JOIN sessions s ON s.id = f.session_id
         WHERE ${clause} AND s.kind = 'main' AND f.session_id != ?
         ORDER BY s.updated_at DESC LIMIT ?`,
      )
      .all(first, ...parts, excl, limit);
  }
  const titleClause = parts.map(() => "instr(lower(title), lower(?)) > 0").join(" AND ");
  const titleHits = db
    .query(`SELECT id sessionId, title, updated_at updatedAt FROM sessions WHERE kind = 'main' AND ${titleClause} AND id != ? ORDER BY updated_at DESC LIMIT 10`)
    .all(...parts, excl) as any[];
  const seen = new Set(rows.map((r) => r.sessionId));
  for (const t of titleHits) {
    if (!seen.has(t.sessionId)) rows.unshift({ ...t, seq: -1, role: "title", snippet: t.title });
  }
  return rows;
}
