// One run of the agent from start to finish: status, the context-overflow retry, and what is left to clean up.
import { isContextOverflow } from "@mariozechner/pi-ai";
import * as store from "../db";
import { shellEnvReady } from "../env";
import { emit } from "../hub";
import { st } from "../i18n";
import type { SessionRunner } from "./session-runner";
import * as setup from "./setup";
import * as context from "./context";
import { appendStopMarker } from "./stop-marker";
import { clearSuggestions, triggerSuggestions } from "./suggestions";
import { logger } from "../log";

const log = logger("agent");

function syncStoppedTranscript(runner: SessionRunner, startSeq: number) {
  appendStopMarker(runner.id, startSeq);
  runner.agent.state.messages = store.loadMessages(runner.id).map((s) => s.message as any);
  store.updateSession(runner.id, { status: "idle", lastError: null, unread: false });
  runner.emitSession();
}

async function run(runner: SessionRunner, fn: () => Promise<void>): Promise<{ started: boolean; ok: boolean; abortedUnacked: boolean }> {
  if (!runner.parent) clearSuggestions(runner);
  runner.stopRequested = false;
  let started = false;
  const t0 = Date.now();
  const startSeq = store.loadMessages(runner.id).length;
  try {
    await shellEnvReady();
    if (runner.stopRequested) {
      syncStoppedTranscript(runner, startSeq);
      return { started: false, ok: false, abortedUnacked: runner.queued.hasUnackedSending };
    }
    setup.prepare(runner);
    started = true;
  } catch (e: any) {
    log.warn("run could not start", { sessionId: runner.id, error: e });
    store.updateSession(runner.id, { status: "error", lastError: e.message });
    runner.emitSession();
    if (!runner.routineContext?.unattended) emit({ type: "notice", sessionId: runner.rootId, level: "error", text: e.message });
    throw e;
  }
  store.updateSession(runner.id, { status: "running", lastError: null, unread: false }, true);
  runner.emitSession();
  runner.setPhase("preparing");
  const info = runner.info();
  log.info("run started", { sessionId: runner.id, kind: info.kind, provider: info.providerId, model: info.modelId, thinking: info.thinking, permissionMode: info.permissionMode, messages: startSeq });
  let ok = true;
  try {
    if (!runner.stopRequested) await fn();
    const last = runner.agent.state.messages[runner.agent.state.messages.length - 1] as any;
    if (
      last?.role === "assistant" &&
      last.stopReason === "error" &&
      !runner.stopRequested &&
      !runner.overflowRetried &&
      isContextOverflow(last, runner.agent.state.model.contextWindow)
    ) {
      runner.overflowRetried = true;
      log.warn("context overflow, compacting and retrying", { sessionId: runner.id, contextWindow: runner.agent.state.model.contextWindow });
      runner.dropTrailingFailure();
      emit({ type: "notice", sessionId: runner.rootId, level: "info", text: st("overflowRetry") });
      await context.compact(runner, { auto: true, full: false });
      if (!runner.stopRequested) await runner.agent.continue();
    }
    const markUnread = info.kind === "main" && !runner.stopRequested ? { unread: true } : {};
    const final = runner.agent.state.messages[runner.agent.state.messages.length - 1] as any;
    if (final?.role === "assistant" && final.stopReason === "error") {
      ok = false;
      log.error("run ended with a model error", { sessionId: runner.id, model: info.modelId, error: final.errorMessage ?? "Unknown error" });
      store.updateSession(runner.id, { status: "error", lastError: final.errorMessage ?? "Unknown error", ...markUnread });
    } else {
      store.updateSession(runner.id, { status: "idle", lastError: null, ...markUnread });
    }
  } catch (e: any) {
    ok = false;
    if (store.isDbOpen()) {
      log.error("run failed", { sessionId: runner.id, model: info.modelId, error: e });
      store.updateSession(runner.id, { status: "error", lastError: e?.message ?? String(e), ...(info.kind === "main" && !runner.stopRequested ? { unread: true } : {}) });
    }
  } finally {
    if (!store.isDbOpen()) {
      runner.overflowRetried = false;
      runner.streaming = null;
      runner.runningTools = {};
      return { started, ok: false, abortedUnacked: false };
    }
    if (runner.stopRequested) {
      syncStoppedTranscript(runner, startSeq);
      ok = true;
    }
    log.info("run finished", { sessionId: runner.id, ok, stopped: runner.stopRequested, ms: Date.now() - t0, queuedLeft: runner.queued.length });
    runner.overflowRetried = false;
    runner.streaming = null;
    runner.setPhase(null);
    runner.runningTools = {};
    runner.emitSession();
    const s = store.getSession(runner.id);
    if (s?.kind === "main") {
      recordTurnMemorySummary(runner.id, startSeq);
      emit({ type: "run_finished", sessionId: runner.id, title: s.title || st("sessionFallback"), ok });
    }
  }
  return { started, ok, abortedUnacked: runner.stopRequested && runner.queued.hasUnackedSending };
}

function recordTurnMemorySummary(sessionId: string, startSeq: number) {
  const msgs = store.loadMessages(sessionId).filter((m) => m.seq >= startSeq);
  if (!msgs.length) return;
  let calledRecall = false, calledSearch = false, calledRead = false, calledWrite = false, calledSessionSearch = false;
  let totalToolCalls = 0, inputTokens = 0, cacheReadTokens = 0, cost = 0;
  for (const { message: m } of msgs) {
    if (m.role !== "assistant") continue;
    for (const c of m.content) {
      if (c.type !== "toolCall") continue;
      totalToolCalls++;
      if (c.name === "memory_recall") calledRecall = true;
      else if (c.name === "memory_search") calledSearch = true;
      else if (c.name === "memory_read") calledRead = true;
      else if (c.name === "memory_write") calledWrite = true;
      else if (c.name === "search_sessions") calledSessionSearch = true;
    }
    if (m.usage) {
      inputTokens += m.usage.input ?? 0;
      cacheReadTokens += m.usage.cacheRead ?? 0;
      cost += m.usage.cost?.total ?? 0;
    }
  }
  store.recordMemoryEvent(
    "turn_memory_summary",
    { calledRecall, calledSearch, calledRead, calledWrite, calledSessionSearch, totalToolCalls, inputTokens, cacheReadTokens, cost: Number(cost.toFixed(6)) },
    { sessionId, turnSeq: startSeq },
  );
}

export function start(runner: SessionRunner, fn: () => Promise<void>): Promise<void> {
  let outcome: { started: boolean; ok: boolean; abortedUnacked: boolean } = { started: false, ok: false, abortedUnacked: false };
  const p = run(runner, fn)
    .then((res) => { outcome = res; })
    .finally(() => {
      if (runner.runPromise !== p) return;
      runner.runPromise = null;
      const interruptId = runner.pendingInterruptId;
      runner.pendingInterruptId = null;
      if (interruptId) {
        const msg = runner.queued.claim(interruptId, { allowRunnable: true });
        if (msg) {
          runner.queued.resumeRemaining();
          start(runner, () => runner.agent.prompt(msg)).catch((e) => log.debug("interrupt run rejected", { sessionId: runner.id, error: e }));
          return;
        }
      }
      if (outcome.started && !outcome.abortedUnacked && runner.queued.length > 0) {
        const next = runner.queued.claimNextBatch();
        if (next?.length) {
          runner.queued.resumeRemaining();
          start(runner, () => runner.agent.prompt(next)).catch((e) => log.debug("queued run rejected", { sessionId: runner.id, error: e }));
          return;
        }
      }
      // Startup failed or a claimed entry was aborted before delivery: pause any remaining entries safely.
      runner.queued.pause();
      if (outcome.started && outcome.ok && !runner.parent && !runner.stopRequested && runner.queued.length === 0 && store.isDbOpen()) {
        triggerSuggestions(runner);
      }
    });
  runner.runPromise = p;
  return p;
}
