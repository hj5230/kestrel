// A paired phone loads a transcript in parts: the latest page, older pages, and only what is new since its own copy.
import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./db";
import { createSession } from "./sessions";
import { sessionDetail } from "./agent/runner";
import { messageImage, REMOTE_IMAGE_MAX_CHARS } from "./agent/detail-window";
import type { AssistantMsg, StoredMessage } from "../shared/protocol";

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const reply = (text: string, ts: number): AssistantMsg => ({ role: "assistant", content: [{ type: "text", text }], stopReason: "stop", provider: "t", model: "t", usage, timestamp: ts });

function fixture(turns: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-detail-window-"));
  store.openDb(dir, true);
  const s = createSession({ cwd: dir });
  let ts = 1_000;
  for (let i = 0; i < turns; i++) {
    store.appendMessage(s.id, { role: "user", content: `q${i}`, timestamp: ts++ });
    store.appendMessage(s.id, reply(`a${i}`, ts++));
    store.appendMessage(s.id, { role: "toolResult", toolCallId: `t${i}`, toolName: "read", content: [{ type: "text", text: "x" }], isError: false, timestamp: ts++ });
  }
  return s.id;
}

const since = (msgs: StoredMessage[]) => {
  const last = msgs[msgs.length - 1];
  return { seq: last.seq, timestamp: (last.message as any).timestamp, count: msgs.length };
};

test("no query sends the whole transcript, as the desktop always got", () => {
  const id = fixture(10);
  const d = sessionDetail(id);
  expect(d.messages.length).toBe(30);
  expect(d.window).toBeUndefined();
});

test("tail starts at a prompt and older pages join up exactly", () => {
  const id = fixture(100);
  const first = sessionDetail(id, { remote: true, query: { tail: 50 } });
  expect(first.messages[0].message.role).toBe("user");
  expect(first.messages.length).toBeLessThanOrEqual(50);
  expect(first.window?.hasOlder).toBe(true);
  let all = first.messages;
  while (true) {
    const page = sessionDetail(id, { remote: true, query: { tail: 50, before: all[0].seq } });
    all = [...page.messages, ...all];
    if (!page.window?.hasOlder) break;
  }
  expect(all.map((m) => m.seq)).toEqual(store.loadMessages(id).map((m) => m.seq));
});

test("since a matching copy sends only what is new; an edited history falls back to a fresh page", () => {
  const id = fixture(5);
  const copy = sessionDetail(id, { remote: true }).messages;
  store.appendMessage(id, { role: "user", content: "new", timestamp: 9_999 });
  const delta = sessionDetail(id, { remote: true, query: { tail: 150, since: since(copy) } });
  expect(delta.window?.delta).toBe(true);
  expect(delta.messages.map((m) => (m.message as any).content)).toEqual(["new"]);

  // Edit and resend: history from seq 3 on is replaced, the seqs are reused with new messages.
  store.truncateMessages(id, 3);
  store.appendMessage(id, { role: "user", content: "edited", timestamp: 20_000 });
  const fresh = sessionDetail(id, { remote: true, query: { tail: 150, since: since(copy) } });
  expect(fresh.window?.delta).toBeUndefined();
  expect(fresh.messages.map((m) => m.seq)).toEqual(store.loadMessages(id).map((m) => m.seq));
});

test("a phone gets large pictures left out and fetches each on its own; small ones stay inline", () => {
  const id = fixture(1);
  const big = "A".repeat(REMOTE_IMAGE_MAX_CHARS + 10);
  const { seq } = store.appendMessage(id, { role: "user", content: [{ type: "text", text: "see" }, { type: "image", data: big, mimeType: "image/png" }, { type: "image", data: "small", mimeType: "image/png" }], timestamp: 5 });
  const phone = sessionDetail(id, { remote: true, query: { tail: 10 } }).messages.find((m) => m.seq === seq)!;
  const blocks = (phone.message as any).content;
  expect(blocks[1]).toEqual({ type: "image", mimeType: "image/png", data: "", omitted: true });
  expect(blocks[2].data).toBe("small");
  expect(messageImage(id, { seq }, 1)?.data).toBe(big);
  expect(messageImage(id, { seq }, 0)).toBeNull();
  const shot = store.appendMessage(id, { role: "toolResult", toolCallId: "shot-1", toolName: "browser_screenshot", content: [{ type: "image", data: big, mimeType: "image/jpeg" }], isError: false, timestamp: 6 });
  expect((sessionDetail(id, { remote: true, query: { tail: 10 } }).messages.find((m) => m.seq === shot.seq)!.message as any).content[0].omitted).toBe(true);
  expect(messageImage(id, { toolCallId: "shot-1" }, 0)?.mimeType).toBe("image/jpeg");
  const desktop = sessionDetail(id).messages.find((m) => m.seq === seq)!;
  expect((desktop.message as any).content[1].data).toBe(big);
});
