// One session's agent: its run state and lifecycle (send, queue, retry, edit, abort). The rest of a run lives
// in the sibling modules it calls into.
import { Agent, type AgentMessage, type StreamFn } from "@mariozechner/pi-agent-core";
import { type ImageContent, type Message } from "@mariozechner/pi-ai";
import type { AssistantMsg, CancelledQueuedMessage, ChatMessage, ContextBreakdown, FileAttachment, SessionDetail, SessionInfo, RunPhase } from "../../shared/protocol";
import * as store from "../db";
import { emit } from "../hub";
import { createVercelStreamFn } from "../llm/vercel-stream";
import { st } from "../i18n";
import { toPiModel } from "../providers";
import { resolveInferenceModel } from "../model/inference";
import { expandSlashCommand } from "../skills";
import { killSessionShells } from "../tools/bash";
import { hydrateRecallWindowState, type RecallWindowState } from "../memory/recall";
import * as setup from "./setup";
import * as context from "./context";
import * as gate from "./gate";
import * as events from "./events";
import * as turn from "./turn";
import { approvals, pendingQuestions } from "./pending";
import { fileAttachmentMarkdown } from "./text";
import { logger } from "../log";
import { MessageQueue } from "./queue";
import { clearSuggestions } from "./suggestions";

const log = logger("agent");

export class SessionRunner {
  // The runner is spread over agent/ by concern (setup, turn, context, gate, events, subagents); those modules read
  // and update the run state below directly, so it is not private.
  readonly id: string;
  readonly agent: Agent;
  readonly defaultStreamFn: StreamFn;
  readonly parent: SessionRunner | null;
  readonly rootId: string;
  readFiles = new Map<string, number>();
  readMemories = new Map<string, string>();
  recallState: RecallWindowState;
  frozenSystemPrompt: { cutSeq: number; role: string; prompt: string } | null = null;
  routineContext: { callerTag: string; allowJournalWrite: boolean; unattended?: boolean; profile?: "routine" | "scheduled" | "predictor" } | null = null;
  readonly queued: MessageQueue;
  suggestions: string[] = [];
  suggestionAbort: AbortController | null = null;
  streaming: AssistantMsg | null = null;
  phase: RunPhase | null = null;
  runningTools: SessionDetail["runningTools"] = {};
  compacting = false;
  compaction: { cutSeq: number; summary: string; at: number } | null = null;
  prunedImagesBeforeSeq = 0;
  toolStarted = new Map<string, number>();
  lastStreamEmit = 0;
  streamTimer: ReturnType<typeof setTimeout> | null = null;
  toolEmitAt = new Map<string, number>();
  runPromise: Promise<void> | null = null;
  overflowRetried = false;
  stopRequested = false;
  pendingInterruptId: string | null = null;

  constructor(info: SessionInfo, parent: SessionRunner | null) {
    this.id = info.id;
    this.parent = parent;
    this.rootId = parent ? parent.rootId : info.id;
    this.suggestions = info.suggestions ?? [];
    this.loadCompaction();
    const messages = store.loadMessages(info.id).map((s) => s.message as AgentMessage);
    this.recallState = hydrateRecallWindowState(messages as ChatMessage[], this.compaction?.cutSeq ?? 0);
    const placeholder = toPiModel({
      providerId: info.providerId,
      id: info.modelId || "unset",
      name: info.modelId,
      contextWindow: 128000,
      maxTokens: 16384,
      reasoning: false,
      vision: false,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      enabled: true,
    });
    this.defaultStreamFn = createVercelStreamFn((m) => {
      const p = store.getProvider(m.provider);
      if (!p || !p.enabled) throw new Error(st("providerNotFound", { id: m.provider }));
      return { model: resolveInferenceModel({ providerId: m.provider, modelId: m.id }), kind: p.kind };
    });
    this.agent = new Agent({
      initialState: { systemPrompt: "", model: placeholder, thinkingLevel: info.thinking as any, tools: [], messages },
      streamFn: this.defaultStreamFn,
      convertToLlm: (msgs) =>
        msgs.filter((m: any) => m.role === "user" || m.role === "toolResult" || (m.role === "assistant" && m.content?.length)) as Message[],
      transformContext: (msgs, signal) => context.transformContext(this, msgs.filter((msg) => !this.queued.isPaused(msg)), signal),
      beforeToolCall: (ctx, signal) => gate.beforeToolCall(this, ctx, signal),
      afterToolCall: async (ctx) => {
        const d = ctx.result?.details as any;
        if (ctx.toolCall.name === "bash" && d && !d.background && d.exitCode !== 0 && d.exitCode !== undefined) return { isError: true };
        return undefined;
      },
      steeringMode: "all",
      followUpMode: "one-at-a-time",
      toolExecution: "parallel",
      sessionId: info.id,
    });
    this.queued = new MessageQueue(this.agent, () => this.emitQueue());
    this.agent.subscribe((e) => events.onEvent(this, e));
  }

  info(): SessionInfo {
    const s = store.getSession(this.id);
    if (!s) throw new Error(st("sessionNotFound"));
    return s;
  }

  get busy() {
    return !!this.runPromise || this.agent.state.isStreaming || this.compacting;
  }

  emitSession() {
    const s = store.getSession(this.id);
    if (s) emit({ type: "session_updated", session: s });
  }

  setPhase(phase: RunPhase | null) {
    if (this.phase === phase) return;
    this.phase = phase;
    emit({ type: "phase", sessionId: this.id, phase });
  }

  emitQueue() {
    emit({ type: "queue", sessionId: this.id, queued: this.queued.snapshot() });
  }

  loadCompaction() {
    const list = store.listCompactions(this.id);
    const last = list[list.length - 1];
    const prevCut = this.compaction?.cutSeq ?? -1;
    this.compaction = last ? { cutSeq: last.cutSeq, summary: last.summary, at: last.createdAt } : null;
    if ((this.compaction?.cutSeq ?? 0) !== prevCut) {
      this.frozenSystemPrompt = null;
      this.prunedImagesBeforeSeq = this.compaction?.cutSeq ?? 0;
      if (this.agent) {
        this.recallState = hydrateRecallWindowState(this.agent.state.messages as ChatMessage[], this.compaction?.cutSeq ?? 0);
      }
    }
  }

  /** Auto-review bookkeeping, shared by the session and its subagents. */
  /** Actions the user approved by hand in this session, newest last, for the auto reviewer. */
  gate: { approved: string[] } = { approved: [] };

  root(): SessionRunner {
    return this.parent ? this.parent.root() : this;
  }

  titlePending = false;
  async send(text: string, images: ImageContent[] = [], files: FileAttachment[] = [], mode: "auto" | "steer" | "followUp" = "auto"): Promise<void> {
    const cwd = this.info().cwd;
    const expanded = text.startsWith("/") ? expandSlashCommand(cwd, text) : null;
    const bodyBase = expanded ?? text;
    const body = files.length ? `${bodyBase}${bodyBase ? "\n\n" : ""}${fileAttachmentMarkdown(files)}` : bodyBase;
    const msg: any = {
      role: "user",
      content: images.length ? [{ type: "text", text: body }, ...images] : body,
      timestamp: Date.now(),
    };
    if (files.length) msg.files = files;
    // display is only for showing a slash command instead of its expansion. The attachment block stays in the
    // text, so the transcript and the export both show the file instead of hiding it behind the typed text.
    if (expanded) msg.display = text;
    log.info("message sent", { sessionId: this.id, busy: this.busy, mode, chars: text.length, images: images.length, files: files.length, slash: !!expanded });
    if (this.busy) {
      const qmode = mode === "steer" && !this.compacting ? "steer" : "followUp";
      // Manual compaction has no SDK turn to consume queued messages.
      const paused = (this.stopRequested || !this.runPromise && !this.agent.state.isStreaming) ? true : undefined;
      this.queued.add({ text, mode: qmode, files, paused, msg });
      return;
    }
    turn.start(this, () => this.agent.prompt(msg)).catch((e) => log.debug("run rejected", { sessionId: this.id, error: e }));
  }

  async sendAndWait(text: string): Promise<void> {
    if (this.busy) throw new Error(st("sessionBusy"));
    await turn.start(this, () => this.agent.prompt(text)).catch((e) => log.debug("run rejected", { sessionId: this.id, error: e }));
  }

  sendQueued(id: string): boolean {
    if (this.busy) throw new Error(st("sessionBusy"));
    const msg = this.queued.claim(id);
    if (!msg) return false;
    this.queued.resumeRemaining();
    turn.start(this, () => this.agent.prompt(msg)).catch((e) => log.debug("run rejected", { sessionId: this.id, error: e }));
    return true;
  }

  promoteQueued(id: string): boolean {
    return this.queued.promote(id);
  }

  interruptQueued(id: string): boolean {
    if (!this.queued.has(id)) return false;
    if (!this.busy) {
      const msg = this.queued.claim(id, { allowRunnable: true });
      if (!msg) return false;
      this.queued.resumeRemaining();
      turn.start(this, () => this.agent.prompt(msg)).catch((e) => log.debug("run rejected", { sessionId: this.id, error: e }));
      return true;
    }
    this.pendingInterruptId = id;
    this.abort();
    return true;
  }

  cancelQueued(id: string): CancelledQueuedMessage | null {
    if (this.pendingInterruptId === id) this.pendingInterruptId = null;
    return this.queued.cancel(id);
  }

  abort() {
    log.info("stop requested", { sessionId: this.id, queued: this.queued.length, tools: Object.keys(this.runningTools).length });
    clearSuggestions(this, { persist: false, broadcast: false });
    this.stopRequested = true;
    for (const a of approvals.values()) if (a.owner === this) a.resolve({ decision: "deny", reason: "aborted" });
    for (const q of pendingQuestions.values()) if (q.owner === this) q.resolve(null);
    this.queued.pause();
    this.agent.abort();
    killSessionShells(this.id);
  }

  dropTrailingFailure() {
    const msgs = this.agent.state.messages;
    const last = msgs[msgs.length - 1] as any;
    if (last?.role === "assistant" && (last.stopReason === "error" || last.stopReason === "aborted")) {
      store.truncateMessages(this.id, msgs.length - 1);
      this.agent.state.messages = msgs.slice(0, -1);
      emit({ type: "messages_reset", sessionId: this.id });
      return true;
    }
    return false;
  }

  async retry() {
    if (this.busy) throw new Error(st("sessionBusy"));
    if (!this.agent.state.messages.length) throw new Error(st("nothingToRetry"));
    log.info("retry", { sessionId: this.id });
    await this.send("Continue");
  }

  async editAndResend(seq: number, text: string, images: ImageContent[] = [], files: FileAttachment[] = []) {
    if (this.busy) throw new Error(st("sessionBusy"));
    const msgs = this.agent.state.messages;
    if (seq < 0 || seq >= msgs.length || (msgs[seq] as any).role !== "user") throw new Error(st("onlyUserEdit"));
    log.info("edit and resend", { sessionId: this.id, seq, dropped: msgs.length - seq });
    store.truncateMessages(this.id, seq);
    this.agent.state.messages = msgs.slice(0, seq);
    this.loadCompaction();
    emit({ type: "messages_reset", sessionId: this.id });
    await this.send(text, images, files);
  }

  /** Adds a message that is not a turn (a merge note): stored, in the model's context, no run started. */
  appendNote(msg: ChatMessage) {
    if (this.busy) throw new Error(st("sessionBusy"));
    clearSuggestions(this);
    const stored = store.appendMessage(this.id, msg);
    this.agent.state.messages = [...this.agent.state.messages, msg as AgentMessage];
    emit({ type: "message_appended", sessionId: this.id, stored });
    this.emitSession();
  }

  async manualCompact(instructions?: string) {
    if (this.busy) throw new Error(st("sessionBusyCompact"));
    setup.prepare(this);
    await context.compact(this, { auto: false, instructions, full: true });
  }

  reloadFromDb() {
    if (this.busy) return;
    this.agent.state.messages = store.loadMessages(this.id).map((s) => s.message as AgentMessage);
    this.suggestions = store.getSession(this.id)?.suggestions ?? [];
    this.loadCompaction();
  }

  /** Where the context window goes; see context.ts. */
  contextBreakdown(): ContextBreakdown {
    return context.contextBreakdown(this);
  }

  compact(opts: Parameters<typeof context.compact>[1]) {
    return context.compact(this, opts);
  }
}
