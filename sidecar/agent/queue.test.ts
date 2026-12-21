// Exercise the real SDK's queue polls, promote-to-interject, interrupt, auto-send on stop/error, and cancel-to-restore payloads.
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@mariozechner/pi-ai";
import type { StreamFn } from "@mariozechner/pi-agent-core";
import * as store from "../db";
import { createSession } from "../sessions";
import { sessionHandlers } from "../rpc/sessions";
import { getRunner, sessionDetail } from "./runner";

let dir: string;
const caller = { remote: false };
const rpc = (method: string, args: Record<string, unknown>) => sessionHandlers[`chat.${method}`](args, caller);

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-queue-"));
  store.openDb(dir, true);
  store.upsertProvider({ id: "queue-fixture", kind: "openai-compatible", name: "Fixture", baseUrl: "http://127.0.0.1:1", apiKey: "fixture", headers: {}, enabled: true, createdAt: Date.now() });
  store.upsertModel({ providerId: "queue-fixture", id: "fixture", name: "Fixture", contextWindow: 100000, maxTokens: 4096, reasoning: false, vision: true, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, enabled: true });
});

afterAll(() => {
  store.closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(stopReason: "stop" | "error" = "stop") {
  const { id } = createSession({ cwd: dir, providerId: "queue-fixture", modelId: "fixture" });
  store.updateSession(id, { title: "Queue fixture" }); // No background title request.
  const runner = getRunner(id);
  let open!: () => void;
  const entered = new Promise<void>((r) => { open = r; });
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const contexts: unknown[][] = [];
  runner.agent.streamFn = (async (model, context, options) => {
    contexts.push(context.messages.filter((m) => m.role === "user").map((m) => m.content));
    if (contexts.length === 1) {
      open();
      await gate;
    }
    const reason = options?.signal?.aborted ? "aborted" : contexts.length === 1 ? stopReason : "stop";
    const msg: AssistantMessage = {
      role: "assistant", content: [{ type: "text", text: "fixture" }],
      api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), stopReason: reason,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      ...(reason === "error" ? { errorMessage: "Scripted failure" } : {}),
    };
    const stream = createAssistantMessageEventStream();
    if (reason === "stop") stream.push({ type: "done", reason, message: msg });
    else stream.push({ type: "error", reason, error: msg });
    return stream;
  }) satisfies StreamFn;
  const rows = () => sessionDetail(id).queued;
  const users = () => store.loadMessages(id).flatMap(({ message }) => message.role === "user" ? [message] : []);
  const waitIdle = async () => { while (runner.runPromise) await runner.runPromise; };
  return { id, runner, contexts, rows, users, entered, release, waitIdle };
}

test("manual Stop auto-sends all pending interjects immediately and keeps followUp queued next", async () => {
  const f = fixture();
  const args = { sessionId: f.id };
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  const files = [{ path: "/tmp/report.txt", name: "report.txt", mimeType: "text/plain", size: 1 }];
  const images = [{ type: "image" as const, data: "aW1hZ2U=", mimeType: "image/png" }];
  try {
    await rpc("send", { ...args, text: "steer 1", files, images });
    await rpc("send", { ...args, text: "steer 2" });
    await rpc("send", { ...args, text: "follow up 1", mode: "followUp" });
    expect(f.rows().map((r) => [r.text, r.mode])).toEqual([
      ["steer 1", "steer"],
      ["steer 2", "steer"],
      ["follow up 1", "followUp"],
    ]);

    rpc("abort", args);
    f.release();
    await starting;
    await f.waitIdle();

    // Turn 2 received BOTH interjects together, and followUp followed right after.
    expect(f.contexts[1]).toEqual([
      [{ type: "text", text: "first" }],
      [{ type: "text", text: expect.stringContaining("steer 1") }, ...images],
      "steer 2",
    ]);
    expect(f.users().map((m) => (typeof m.content === "string" ? m.content : (m.content[0] as any).text))).toEqual([
      "first",
      expect.stringContaining("steer 1"),
      "steer 2",
      "follow up 1",
    ]);
    expect(f.rows()).toEqual([]);
  } finally {
    f.release();
    await f.waitIdle();
  }
});

test("promoteQueued switches followUp to steer; interruptQueued aborts immediately and sends that message", async () => {
  const f = fixture();
  const args = { sessionId: f.id };
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  try {
    await rpc("send", { ...args, text: "queued item", mode: "followUp" });
    await rpc("send", { ...args, text: "later item", mode: "followUp" });
    const [firstQ, secondQ] = f.rows();
    expect(firstQ.mode).toBe("followUp");

    expect(rpc("promoteQueued", { ...args, id: firstQ.id })).toBe(true);
    expect(f.rows()[0].mode).toBe("steer");

    expect(rpc("interruptQueued", { ...args, id: firstQ.id })).toBe(true);
    f.release();
    await starting;
    await f.waitIdle();

    expect(f.contexts[1]).toEqual([[{ type: "text", text: "first" }], "queued item"]);
    expect(f.users().map((m) => (typeof m.content === "string" ? m.content : (m.content[0] as any).text))).toEqual([
      "first",
      "queued item",
      "later item",
    ]);
    expect(f.rows()).toEqual([]);
    expect(secondQ.id).toBeTruthy();
  } finally {
    f.release();
    await f.waitIdle();
  }
});

test("passive model error auto-sends the next queued followUp message instead of pausing it", async () => {
  const f = fixture("error");
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  await f.runner.send("next queued", [], [], "followUp");
  await f.runner.send("second queued", [], [], "followUp");
  f.release();
  await starting;
  await f.waitIdle();

  // First auto-dispatched turn got only the next queued message, then second followed in the next turn.
  expect(f.contexts[1]).toEqual([[{ type: "text", text: "first" }], "next queued"]);
  expect(f.contexts[2]).toEqual([[{ type: "text", text: "first" }], "next queued", "second queued"]);
  expect(f.rows()).toEqual([]);
});

test("cancelQueued removes an entry and returns its text, images, and files for composer restoration", async () => {
  const f = fixture();
  const args = { sessionId: f.id };
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  const files = [{ path: "/tmp/doc.md", name: "doc.md", mimeType: "text/markdown", size: 42 }];
  const images = [{ type: "image" as const, data: "aW1hZ2U=", mimeType: "image/png" }];
  try {
    await rpc("send", { ...args, text: "bring me back", files, images, mode: "followUp" });
    const [row] = f.rows();
    expect(row.imageCount).toBe(1);
    const cancelled = rpc("cancelQueued", { ...args, id: row.id });
    expect(cancelled).toEqual({ text: "bring me back", images, files });
    expect(f.rows()).toEqual([]);
    expect(rpc("cancelQueued", { ...args, id: row.id })).toBeNull();
  } finally {
    f.release();
    await starting;
    await f.waitIdle();
  }
});

test("cancelling inside an SDK-drained batch does not enqueue a second copy", async () => {
  const f = fixture();
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  const now = Date.now;
  try {
    Date.now = () => 1;
    await f.runner.send("one");
    await f.runner.send("two");
    await f.runner.send("cancel", [], [], "followUp");
  } finally {
    Date.now = now;
  }
  const [one, two, cancel] = f.rows();
  let atTwo: string[] | undefined;
  const off = f.runner.agent.subscribe((event) => {
    if (event.type === "message_start" && event.message.role === "user" && event.message.content === "one") f.runner.cancelQueued(cancel.id);
    if (event.type === "message_start" && event.message.role === "user" && event.message.content === "two") atTwo = f.rows().map((row) => row.id);
  });
  f.release();
  await starting;
  await f.waitIdle();
  off();
  expect(atTwo).toEqual([two.id]);
  expect(one.id).not.toBe(two.id);
  expect(f.users().slice(1).map((m) => m.content)).toEqual(["one", "two"]);
  expect(f.rows()).toEqual([]);
});
