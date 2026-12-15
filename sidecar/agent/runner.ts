// The live runners, one per session that has been used since start, and the detail view of a session.
import type { SessionDetail } from "../../shared/protocol";
import * as store from "../db";
import { st } from "../i18n";
import { SessionRunner } from "./session-runner";
import { approvals } from "./pending";
import { listQuestions } from "../db/questions";
import { currentSeq } from "../hub";

export const runners = new Map<string, SessionRunner>();

export function getRunner(id: string): SessionRunner {
  let r = runners.get(id);
  if (!r) {
    const info = store.getSession(id);
    if (!info) throw new Error(st("sessionNotFound"));
    r = new SessionRunner(info, null);
    runners.set(id, r);
  }
  return r;
}

export function peekRunner(id: string): SessionRunner | undefined {
  return runners.get(id);
}

export function dropRunner(id: string) {
  const r = runners.get(id);
  if (r) {
    r.abort();
    runners.delete(id);
  }
}

const REMOTE_TOOL_IMAGE_MAX_CHARS = 64_000;

function slimRemoteMessages(messages: ReturnType<typeof store.loadMessages>) {
  return messages.map((m) => {
    if (m.message.role !== "toolResult") return m;
    let changed = false;
    const content = m.message.content.map((block) => {
      if (block.type === "image" && block.data.length > REMOTE_TOOL_IMAGE_MAX_CHARS) {
        changed = true;
        return { ...block, data: "", omitted: true };
      }
      return block;
    });
    return changed ? { ...m, message: { ...m.message, content } } : m;
  });
}

export function sessionDetail(id: string, opts?: { omitToolImages?: boolean }): SessionDetail {
  const info = store.getSession(id);
  if (!info) throw new Error(st("sessionNotFound"));
  const r = runners.get(id);
  const rawMessages = store.loadMessages(id);
  return {
    session: info,
    messages: opts?.omitToolImages ? slimRemoteMessages(rawMessages) : rawMessages,
    compactions: store.listCompactions(id),
    approvals: [...approvals.values()].filter((a) => a.request.sessionId === id).map((a) => a.request),
    questions: listQuestions(id).map((q) => q.request),
    streaming: r?.streaming ?? null,
    phase: r?.phase ?? null,
    runningTools: r?.runningTools ?? {},
    queued: r?.queued.snapshot() ?? [],
    compacting: r?.compacting ?? false,
    eventSeq: currentSeq(),
  };
}

export { respondApproval, respondQuestion } from "./pending";
