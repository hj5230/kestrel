// Sessions and what runs in them: create, update, fork, merge, export, chat turns, and answers to the agent.
import fs from "node:fs";
import type { DetailQuery, FileAttachment, SessionInfo } from "../../shared/protocol";
import { dropRunner, getRunner, peekRunner, respondApproval, respondQuestion, sessionDetail } from "../agent/runner";
import { messageImage } from "../agent/detail-window";
import { sessionFilePreview } from "../file-preview";
import { collectInstructions } from "../agent/prompt";
import * as store from "../db";
import { collapseHome, expandHome } from "../env";
import { emit } from "../hub";
import { st } from "../i18n";
import { mcpStatuses } from "../mcp";
import { createSession, exportMarkdown, forkSession } from "../sessions";
import { assertNotMerging, listMergeJobs, queueMerge } from "../merge-jobs";
import { discoverSkills } from "../skills";
import { removeSessionUploads } from "../uploads";
import type { Handler } from "./types";
import { appInfo } from "../app-info";
import { assertNoRecoveredQuestions, cancelRecoveredQuestions } from "../agent/pending";
import { logger } from "../log";

const log = logger("session");
const CLIENT_MSG_TTL_MS = 5 * 60_000;
const seenClientMsgs = new Map<string, number>();

function isDuplicateClientMsg(sessionId: string, clientMsgId?: string): boolean {
  if (!clientMsgId) return false;
  const now = Date.now();
  if (seenClientMsgs.size > 500) {
    for (const [k, ts] of seenClientMsgs) if (now - ts > CLIENT_MSG_TTL_MS) seenClientMsgs.delete(k);
  }
  const key = `${sessionId}:${clientMsgId}`;
  const prev = seenClientMsgs.get(key);
  if (prev !== undefined && now - prev <= CLIENT_MSG_TTL_MS) return true;
  seenClientMsgs.set(key, now);
  return false;
}

export const sessionHandlers: Record<string, Handler> = {
  "sessions.list": ({ archived } = {}) => store.listSessions({ archived }),
  "sessions.markRead": ({ id }: { id: string }) => {
    const cur = store.getSession(id);
    if (!cur || !cur.unread) return true;
    store.updateSession(id, { unread: false });
    emit({ type: "session_updated", session: store.getSession(id)! });
    return true;
  },
  "sessions.get": ({ id, tail, before, since }: { id: string } & DetailQuery, caller) =>
    sessionDetail(id, { remote: caller.remote, query: tail !== undefined || before !== undefined || since ? { tail, before, since } : undefined }),
  "sessions.image": ({ id, seq, toolCallId, index }: { id: string; seq?: number; toolCallId?: string; index: number }) => messageImage(id, { seq, toolCallId }, index),
  "sessions.file": ({ id, seq, index, name }: { id: string; seq?: number; index?: number; name?: string }, caller) =>
    sessionFilePreview(appInfo().dataDir, { id, seq, index, name, remote: caller.remote }),
  "sessions.create": (input: Partial<SessionInfo>) => {
    const s = createSession(input);
    emit({ type: "session_updated", session: s });
    return s;
  },
  "sessions.update": ({ id, patch }: { id: string; patch: Partial<SessionInfo> }) => {
    assertNotMerging(id);
    if (patch.cwd) {
      patch.cwd = expandHome(patch.cwd);
      if (!fs.existsSync(patch.cwd)) throw new Error(st("dirNotFound", { path: patch.cwd }));
    }
    const allowed: (keyof SessionInfo)[] = ["title", "cwd", "providerId", "modelId", "thinking", "permissionMode", "pinned", "archived"];
    const clean: Partial<SessionInfo> = {};
    for (const k of allowed) if (k in patch) (clean as any)[k] = (patch as any)[k];
    store.updateSession(id, clean);
    log.info("session updated", { sessionId: id, keys: Object.keys(clean) });
    const s = store.getSession(id)!;
    emit({ type: "session_updated", session: s });
    return s;
  },
  "sessions.delete": ({ id }) => {
    assertNotMerging(id);
    dropRunner(id);
    const deleted = store.deleteSession(id);
    log.info("session deleted", { sessionId: id, removed: deleted.length });
    for (const sessionId of deleted) removeSessionUploads(appInfo().dataDir, sessionId);
    emit({ type: "session_deleted", id });
    return true;
  },
  "sessions.fork": ({ id, seq }: { id: string; seq?: number }) => {
    const upto = seq ?? (store.db.query("SELECT COALESCE(MAX(seq), -1) AS seq FROM messages WHERE session_id = ?").get(id) as { seq: number }).seq;
    const s = forkSession(id, upto, appInfo().dataDir);
    emit({ type: "session_updated", session: s });
    return s;
  },
  // A fork stands on its own: it leaves its source's tree and merges back like any other session.
  "sessions.detach": ({ id }) => {
    assertNotMerging(id);
    store.updateSession(id, { forkOf: null });
    const s = store.getSession(id)!;
    emit({ type: "session_updated", session: s });
    return s;
  },
  "sessions.merge": ({ id, into, instructions }) => queueMerge(id, into, instructions?.trim() || undefined),
  "sessions.mergeJobs": () => listMergeJobs(),
  "sessions.export": ({ id }) => exportMarkdown(id),
  // One stored message per line, as the session's own record (no rendering), for pasting into other tools.
  "sessions.jsonl": ({ id }) => {
    if (!store.getSession(id)) throw new Error(st("sessionNotFound"));
    return store.loadMessages(id).map((m) => JSON.stringify({ seq: m.seq, ...m.message })).join("\n");
  },
  "sessions.contextBreakdown": ({ id }) => getRunner(id).contextBreakdown(),
  "sessions.search": ({ query, limit }) => store.searchMessages(query, limit ?? 40),
  "sessions.context": ({ id }) => {
    const s = store.getSession(id);
    if (!s) throw new Error(st("sessionNotFound"));
    return {
      instructions: collectInstructions(s.cwd).map((f) => ({ path: collapseHome(f.path), scope: f.scope, chars: f.content.length })),
      skills: discoverSkills(s.cwd).length,
      mcp: mcpStatuses().filter((m) => m.state === "connected").map((m) => ({ name: m.name, tools: m.tools.length })),
    };
  },
  "chat.send": async ({ sessionId, text, images, files, mode, clientMsgId }: { sessionId: string; text: string; images?: any[]; files?: FileAttachment[]; mode?: "auto" | "steer" | "followUp"; clientMsgId?: string }) => {
    assertNotMerging(sessionId);
    assertNoRecoveredQuestions(sessionId);
    if (isDuplicateClientMsg(sessionId, clientMsgId)) {
      log.debug("duplicate chat.send ignored", { sessionId, clientMsgId });
      return true;
    }
    await getRunner(sessionId).send(text, images ?? [], files ?? [], mode ?? "auto");
    return true;
  },
  "chat.abort": ({ sessionId }) => {
    const runner = peekRunner(sessionId);
    if (runner?.busy) runner.abort();
    else cancelRecoveredQuestions(sessionId);
    return true;
  },
  "chat.retry": async ({ sessionId }) => {
    assertNotMerging(sessionId);
    assertNoRecoveredQuestions(sessionId);
    await getRunner(sessionId).retry();
    return true;
  },
  "chat.edit": async ({ sessionId, seq, text, images, files }: { sessionId: string; seq: number; text: string; images?: any[]; files?: FileAttachment[] }) => {
    assertNotMerging(sessionId);
    assertNoRecoveredQuestions(sessionId);
    await getRunner(sessionId).editAndResend(seq, text, images ?? [], files ?? []);
    return true;
  },
  "chat.compact": async ({ sessionId, instructions }) => {
    assertNotMerging(sessionId);
    assertNoRecoveredQuestions(sessionId);
    await getRunner(sessionId).manualCompact(instructions);
    return true;
  },
  "chat.sendQueued": ({ sessionId, id }) => {
    assertNotMerging(sessionId);
    assertNoRecoveredQuestions(sessionId);
    return getRunner(sessionId).sendQueued(id);
  },
  "chat.promoteQueued": ({ sessionId, id }) => {
    assertNotMerging(sessionId);
    return peekRunner(sessionId)?.promoteQueued(id) ?? false;
  },
  "chat.interruptQueued": ({ sessionId, id }) => {
    assertNotMerging(sessionId);
    assertNoRecoveredQuestions(sessionId);
    return getRunner(sessionId).interruptQueued(id);
  },
  "chat.cancelQueued": ({ sessionId, id }) => {
    return peekRunner(sessionId)?.cancelQueued(id) ?? null;
  },
  "approvals.respond": ({ id, decision, reason, pattern }) => {
    respondApproval(id, decision, reason, pattern);
    return true;
  },
  /** `answers: null` dismisses the question. */
  "questions.respond": async ({ id, answers }) => {
    await respondQuestion(id, answers ?? null);
    return true;
  },
};
