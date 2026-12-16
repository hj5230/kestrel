// Bounds multi-turn vision payloads by replacing older toolResult image blocks with lightweight placeholders.
// Uses a monotonic watermark (`prunedBefore`) with hysteresis so prompt cache prefixes stay stable across turns.
import type { AgentMessage } from "@mariozechner/pi-agent-core";

export interface PruneImageOptions {
  /** Trigger pruning once active toolResult images exceed this count. */
  maxImages?: number;
  /** Target number of most-recent toolResult images to keep when pruning triggers. */
  keepImages?: number;
  /** Trigger pruning once active toolResult base64 bytes exceed this ceiling. */
  maxBytes?: number;
  /** Target base64 byte budget for kept toolResult images (newest 1 is always kept). */
  keepBytes?: number;
}

const DEFAULTS: Required<PruneImageOptions> = {
  maxImages: 8,
  keepImages: 4,
  maxBytes: 6 * 1024 * 1024,
  keepBytes: 4 * 1024 * 1024,
};

function imageBytesIn(msg: any): { count: number; bytes: number } {
  if (msg?.role !== "toolResult" || !Array.isArray(msg.content)) return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  for (const b of msg.content) {
    if (b?.type === "image" && typeof b.data === "string" && b.data.length > 0) {
      count++;
      bytes += b.data.length;
    }
  }
  return { count, bytes };
}

function stripImages(msg: any): AgentMessage {
  const firstText = Array.isArray(msg.content)
    ? msg.content.find((b: any) => b?.type === "text" && typeof b.text === "string")?.text ?? ""
    : "";
  const pathMatch = firstText.match(/^Image\s+(\S+)/);
  const hint = pathMatch
    ? `[Image omitted from earlier tool result (${pathMatch[1]}) to keep request size bounded; call read again if needed.]`
    : "[Image omitted from earlier tool result to keep request size bounded; re-read if needed.]";
  const nextContent = msg.content.map((b: any) =>
    b?.type === "image" ? { type: "text", text: hint } : b,
  );
  return { ...msg, content: nextContent };
}

/**
 * Prunes image blocks from older `toolResult` messages (never touching `user` messages or persisted DB rows).
 * `startSeq` is the message index of `messages[0]` in the full session transcript, and `prunedBefore` is the
 * monotonic seq watermark below which toolResult images are already omitted.
 */
export function pruneToolImages(
  messages: AgentMessage[],
  startSeq: number,
  prunedBefore: number,
  opts: PruneImageOptions = {},
): { messages: AgentMessage[]; nextPrunedBefore: number; omittedCount: number; omittedBytes: number } {
  const cfg = { ...DEFAULTS, ...opts };
  let watermark = Math.max(prunedBefore, startSeq);

  const active: { seq: number; count: number; bytes: number }[] = [];
  let activeCount = 0;
  let activeBytes = 0;
  for (let i = 0; i < messages.length; i++) {
    const seq = startSeq + i;
    if (seq < watermark) continue;
    const info = imageBytesIn(messages[i]);
    if (info.count > 0) {
      active.push({ seq, ...info });
      activeCount += info.count;
      activeBytes += info.bytes;
    }
  }

  if (activeCount > cfg.maxImages || activeBytes > cfg.maxBytes) {
    // Walk newest -> oldest, keeping up to keepImages & keepBytes (always keep the newest 1 image message).
    let keptCount = 0;
    let keptBytes = 0;
    let keepFromSeq = active[active.length - 1].seq;
    for (let i = active.length - 1; i >= 0; i--) {
      const item = active[i];
      const isNewest = i === active.length - 1;
      if (!isNewest && (keptCount + item.count > cfg.keepImages || keptBytes + item.bytes > cfg.keepBytes)) {
        break;
      }
      keptCount += item.count;
      keptBytes += item.bytes;
      keepFromSeq = item.seq;
    }
    if (keepFromSeq > watermark) watermark = keepFromSeq;
  }

  let omittedCount = 0;
  let omittedBytes = 0;
  const out = messages.map((m, i) => {
    const seq = startSeq + i;
    if (seq >= watermark) return m;
    const info = imageBytesIn(m);
    if (!info.count) return m;
    omittedCount += info.count;
    omittedBytes += info.bytes;
    return stripImages(m);
  });

  return { messages: out, nextPrunedBefore: watermark, omittedCount, omittedBytes };
}
