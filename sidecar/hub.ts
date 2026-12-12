// Sidecar event hub: monotonic event sequence, per-boot instanceId, and a coalescing ring buffer
// so reconnecting mobile clients can resume seamlessly after brief drops or route upgrades.
import { randomUUID } from "node:crypto";
import type { ServerEvent } from "../shared/protocol";
import { logger } from "./log";

type Listener = (e: ServerEvent, seq: number) => void;

interface BufferedEvent {
  seq: number;
  at: number;
  event: ServerEvent;
  coalesceKey?: string;
}

const MAX_BUFFER = 512;
const MAX_AGE_MS = 5 * 60_000;

export let instanceId: string = randomUUID();
const listeners = new Set<Listener>();
const buffer: BufferedEvent[] = [];
let seq = 0;
let evictedSeq = 0;

function coalesceKeyOf(e: ServerEvent): string | undefined {
  switch (e.type) {
    case "stream":
      return `stream:${e.sessionId}`;
    case "tool_update":
      return `tool_update:${e.sessionId}:${e.toolCallId}`;
    case "phase":
      return `phase:${e.sessionId}`;
    case "mcp_status":
      return "mcp_status";
    case "merge_jobs_updated":
      return "merge_jobs_updated";
    default:
      return undefined;
  }
}

function prune(now: number) {
  while (buffer.length > MAX_BUFFER) {
    const dropped = buffer.shift()!;
    if (dropped.seq > evictedSeq) evictedSeq = dropped.seq;
  }
  while (buffer.length > 0 && now - buffer[0].at > MAX_AGE_MS) {
    const dropped = buffer.shift()!;
    if (dropped.seq > evictedSeq) evictedSeq = dropped.seq;
  }
}

export function currentSeq(): number {
  return seq;
}

export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(e: ServerEvent) {
  const nextSeq = ++seq;
  const now = Date.now();
  const key = coalesceKeyOf(e);
  if (key) {
    const idx = buffer.findIndex((item) => item.coalesceKey === key);
    if (idx !== -1) buffer.splice(idx, 1);
  }
  buffer.push({ seq: nextSeq, at: now, event: e, coalesceKey: key });
  prune(now);

  for (const fn of listeners) {
    try {
      fn(e, nextSeq);
    } catch (err) {
      logger("hub").warn("an event listener threw", { event: e.type, error: err });
    }
  }
}

export type ReplayResult =
  | { mode: "resumed"; seq: number; events: { seq: number; event: ServerEvent }[] }
  | { mode: "resync_required"; seq: number };

export function replaySince(clientInstance: string | null, afterSeq: number): ReplayResult {
  prune(Date.now());
  if (!clientInstance || clientInstance !== instanceId || afterSeq <= 0 || afterSeq < evictedSeq || afterSeq > seq) {
    return { mode: "resync_required", seq };
  }
  const events = buffer
    .filter((item) => item.seq > afterSeq)
    .map((item) => ({ seq: item.seq, event: item.event }));
  return { mode: "resumed", seq, events };
}

export function clientCount() {
  return listeners.size;
}

/** Test-only helper to isolate hub sequence state between test cases. */
export function resetHubForTest(nextInstanceId: string = randomUUID()) {
  instanceId = nextInstanceId;
  buffer.length = 0;
  seq = 0;
  evictedSeq = 0;
}
