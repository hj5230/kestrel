// The live runners, one per session that has been used since start, and the detail view of a session.
import type { DetailQuery, SessionDetail } from "../../shared/protocol";
import * as store from "../db";
import { st } from "../i18n";
import { SessionRunner } from "./session-runner";
import { approvals } from "./pending";
import { listQuestions } from "../db/questions";
import { currentSeq } from "../hub";
import { selectMessages, slimMessage } from "./detail-window";
import { clearSuggestions } from "./suggestions";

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
    clearSuggestions(r, { persist: false, broadcast: false });
    r.abort();
    runners.delete(id);
  }
}

/** The detail view of a session. `remote` callers (a paired phone) get large pictures left out; `query` picks a part. */
export function sessionDetail(id: string, opts?: { remote?: boolean; query?: DetailQuery }): SessionDetail {
  const info = store.getSession(id);
  if (!info) throw new Error(st("sessionNotFound"));
  const r = runners.get(id);
  // Read the event sequence first: anything emitted while the snapshot is built is replayed on top of it, never lost.
  const eventSeq = currentSeq();
  const { messages, window } = selectMessages(id, opts?.query);
  const persistedSuggestions = r ? r.suggestions : (info.suggestions ?? []);
  return {
    session: info,
    messages: opts?.remote ? messages.map(slimMessage) : messages,
    compactions: store.listCompactions(id),
    approvals: [...approvals.values()].filter((a) => a.request.sessionId === id).map((a) => a.request),
    questions: listQuestions(id).map((q) => q.request),
    streaming: r?.streaming ?? null,
    phase: r?.phase ?? null,
    runningTools: r?.runningTools ?? {},
    queued: r?.queued.snapshot() ?? [],
    suggestions: store.getSettings().suggestionsBeta ? persistedSuggestions : [],
    compacting: r?.compacting ?? false,
    eventSeq,
    ...(window ? { window } : {}),
  };
}

export { respondApproval, respondQuestion } from "./pending";
