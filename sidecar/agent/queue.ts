// Prepared user messages stay here until the SDK acknowledges them in the transcript.
import type { Agent, AgentMessage } from "@mariozechner/pi-agent-core";
import type { QueuedMessage } from "../../shared/protocol";
import { newId } from "../sessions";

type Entry = QueuedMessage & { msg: AgentMessage };

export class MessageQueue {
  private rows: Entry[] = [];
  private sending: Entry | undefined;
  private rebuilt = false;
  // A cancelled paused row may still be in a batch the SDK drained just before Stop.
  private pausedMessages = new WeakSet<AgentMessage>();

  constructor(private agent: Agent, private changed: () => void) {}

  get length() { return this.rows.length; }
  get hasRunnable() { return this.rows.some((q) => !q.paused); }

  snapshot(): QueuedMessage[] {
    return this.rows.map(({ msg, ...row }) => row);
  }

  add(row: Omit<Entry, "id">) {
    const q = { ...row, id: newId("q_") };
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
    for (const q of this.rows) if (!q.paused && q !== this.sending) this.enqueue(q);
  }

  cancel(id: string) {
    const q = this.rows.find((row) => row.id === id);
    if (!q || q === this.sending) return;
    this.rows = this.rows.filter((row) => row !== q);
    if (!q.paused) {
      this.rebuilt = true;
      this.rebuild();
    }
    this.changed();
  }

  claim(id: string): AgentMessage | undefined {
    const q = this.rows.find((row) => row.id === id && row.paused);
    if (!q) return;
    this.sending = q;
    delete q.paused;
    this.pausedMessages.delete(q.msg);
    return q.msg;
  }

  isPaused(msg: AgentMessage): boolean {
    return this.pausedMessages.has(msg);
  }

  acknowledge(msg: AgentMessage) {
    // The SDK emits the same user message object; timestamps can collide within a batch.
    const index = this.rows.findIndex((q) => q.msg === msg);
    if (index < 0) return;
    const [q] = this.rows.splice(index, 1);
    if (q === this.sending) this.sending = undefined;
    // Cancel can rebuild a batch while the SDK is already emitting it. Remove any
    // re-enqueued copies as each original is acknowledged, before the next SDK poll.
    if (this.rebuilt) this.rebuild();
    this.changed();
  }

  pause() {
    this.agent.clearAllQueues();
    this.sending = undefined;
    this.rebuilt = false;
    if (!this.hasRunnable) return;
    for (const q of this.rows) {
      q.paused = true;
      this.pausedMessages.add(q.msg);
    }
    this.changed();
  }
}
