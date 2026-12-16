// What a session's detail view sends: the whole transcript to the desktop, and to a paired phone only the part it
// needs (the latest page, an older page, or what came after its own copy), with large pictures left out.
import type { ChatMessage, DetailQuery, DetailWindow, ImageBlock, StoredMessage } from "../../shared/protocol";
import * as store from "../db";

/** Pictures larger than this go to a phone only when it asks for that one picture (sessions.image). */
export const REMOTE_IMAGE_MAX_CHARS = 64_000;
const MAX_PAGE = 500;

export function slimMessage<T extends StoredMessage>(m: T): T {
  const msg = m.message as ChatMessage;
  if (msg.role === "assistant" || typeof msg.content === "string") return m;
  let changed = false;
  const content = (msg.content as any[]).map((block) => {
    if (block?.type === "image" && typeof block.data === "string" && block.data.length > REMOTE_IMAGE_MAX_CHARS) {
      changed = true;
      return { type: "image", mimeType: block.mimeType, data: "", omitted: true } satisfies ImageBlock;
    }
    return block;
  });
  return changed ? { ...m, message: { ...msg, content } as ChatMessage } : m;
}

export function selectMessages(id: string, q: DetailQuery | undefined): { messages: StoredMessage[]; window?: DetailWindow } {
  if (!q || (q.tail === undefined && q.before === undefined && !q.since)) return { messages: store.loadMessages(id) };
  const s = q.since;
  if (s && Number.isInteger(s.seq) && store.prefixMatches(id, s.seq, s.timestamp, s.count)) {
    return { messages: store.loadMessagesAfter(id, s.seq), window: { delta: true, hasOlder: false } };
  }
  const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(q.tail ?? 150)));
  const page = store.loadMessagesPage(id, limit, q.before);
  let { messages } = page;
  // Start a page at a prompt so a turn is never cut in half; what is dropped comes with the next older page.
  if (page.hasOlder || q.before !== undefined) {
    const firstPrompt = messages.findIndex((m) => m.message.role === "user");
    if (firstPrompt > 0) return { messages: messages.slice(firstPrompt), window: { hasOlder: true } };
  }
  return { messages, window: { hasOlder: page.hasOlder } };
}

/** One picture of a stored message (by seq, or a tool result by its call id), for a phone sent the message without it. */
export function messageImage(id: string, ref: { seq?: number; toolCallId?: string }, index: number): { data: string; mimeType: string } | null {
  const m = typeof ref.seq === "number" ? store.loadMessage(id, ref.seq) : ref.toolCallId ? store.loadToolResult(id, ref.toolCallId) : null;
  const content = m && m.message.role !== "assistant" ? (m.message.content as any) : null;
  const block = Array.isArray(content) ? content[index] : null;
  return block?.type === "image" && typeof block.data === "string" ? { data: block.data, mimeType: block.mimeType } : null;
}
