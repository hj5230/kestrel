// Prepared user messages stay here until the SDK acknowledges them in the transcript.
import type { Agent, AgentMessage } from "@mariozechner/pi-agent-core";
import type { CancelledQueuedMessage, ImageBlock, QueuedMessage } from "../../shared/protocol";
import { newId } from "../sessions";

type Entry = QueuedMessage & { msg: AgentMessage };

function extractImages(msg: AgentMessage): ImageBlock[] {
  const content = (msg as any)?.content;
  if (!Array.isArray(content)) return [];
  return content
    .filter((b: any) => b?.type === "image" && typeof b.data === "string" && typeof b.mimeType === "string")
    .map((b: any) => ({ type: "image" as const, data: b.data, mimeType: b.mimeType }));
}

export class MessageQueue {
  private rows: Entry[] = [];
  private sending = new Set<Entry>();
  private rebuilt = false;
  // A cancelled paused row may still be in a batch the SDK drained just before Stop.
  private pausedMessages = new WeakSet<AgentMessage>();

  constructor(private agent: Agent, private changed: () => void) {}

  get length() { return this.rows.length; }
  get hasRunnable() { return this.rows.some((q) => !q.paused); }
  get hasUnackedSending() { return this.sending.size > 0; }

  snapshot(): QueuedMessage[] {
    return this.rows.map(({ msg, ...row }) => row);
  }

  add(row: Omit<Entry, "id">) {
    const imageCount = extractImages(row.msg).length;
    const q: Entry = { ...row, ...(imageCount ? { imageCount } : {}), id: newId("q_") };
    this.rows.push(q);
    if (q.paused) this.pausedMessages.add(q.msg);
    else this.enqueue(q);
    this.changed();
  }

  private enqueue(q: Entry) {
    if (q.mode === "followUp") this.agent.followUp(q.msg);
    else this.agent.steer(q.msg);
  }

  private rebuild() {
    this.agent.clearAllQueues();
    for (const q of this.rows) if (!q.paused && !this.sending.has(q)) this.enqueue(q);
  }

  /** Promote a queued (followUp) message to interject (steer) immediately. */
  promote(id: string): boolean {
    const q = this.rows.find((row) => row.id === id && !this.sending.has(row));
    if (!q || q.mode === "steer") return false;
    q.mode = "steer";
    if (!q.paused) {
      this.rebuilt = true;
      this.rebuild();
    }
    this.changed();
    return true;
  }

  has(id: string): boolean {
    return this.rows.some((row) => row.id === id && !this.sending.has(row));
  }

  /** Removes a pending entry and returns its payload (text + images + files) for restoring into the composer. */
  cancel(id: string): CancelledQueuedMessage | null {
    const q = this.rows.find((row) => row.id === id);
    if (!q || this.sending.has(q)) return null;
    this.rows = this.rows.filter((row) => row !== q);
    if (!q.paused) {
      this.rebuilt = true;
      this.rebuild();
    }
    this.changed();
    return { text: q.text, images: extractImages(q.msg), files: q.files ? [...q.files] : [] };
  }

  /** Claims a specific row (paused or runnable) to start immediately as the next prompt. */
  claim(id: string, opts: { allowRunnable?: boolean } = {}): AgentMessage | undefined {
    const q = this.rows.find((row) => row.id === id && !this.sending.has(row) && (opts.allowRunnable || row.paused));
    if (!q) return;
    this.sending.add(q);
    delete q.paused;
    this.pausedMessages.delete(q.msg);
    return q.msg;
  }

  /** Claims the next auto-send batch after a run stops: all pending interjects, or otherwise the next queued message. */
  claimNextBatch(): AgentMessage[] | undefined {
    const available = this.rows.filter((q) => !this.sending.has(q));
    if (!available.length) return;
    const steers = available.filter((q) => q.mode === "steer");
    const picked = steers.length ? steers : [available[0]!];
    for (const q of picked) {
      this.sending.add(q);
      delete q.paused;
      this.pausedMessages.delete(q.msg);
    }
    return picked.map((q) => q.msg);
  }

  /** Re-enqueues any remaining rows (outside the currently claimed batch) into the newly started turn. */
  resumeRemaining() {
    for (const q of this.rows) {
      if (this.sending.has(q)) continue;
      delete q.paused;
      this.pausedMessages.delete(q.msg);
    }
    this.rebuilt = false;
    this.rebuild();
    this.changed();
  }

  isPaused(msg: AgentMessage): boolean {
    return this.pausedMessages.has(msg);
  }

  acknowledge(msg: AgentMessage) {
    // The SDK emits the same user message object; timestamps can collide within a batch.
    const index = this.rows.findIndex((q) => q.msg === msg);
    if (index < 0) return;
    const [q] = this.rows.splice(index, 1);
    this.sending.delete(q);
    // Cancel/promote can rebuild a batch while the SDK is already emitting it. Remove any
    // re-enqueued copies as each original is acknowledged, before the next SDK poll.
    if (this.rebuilt) this.rebuild();
    this.changed();
  }

  pause() {
    this.agent.clearAllQueues();
    this.sending.clear();
    this.rebuilt = false;
    if (!this.hasRunnable) return;
    for (const q of this.rows) {
      q.paused = true;
      this.pausedMessages.add(q.msg);
    }
    this.changed();
  }
}
