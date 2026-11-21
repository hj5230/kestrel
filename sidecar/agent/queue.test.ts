// Exercise the real SDK's queue polls and message acknowledgments with an in-process scripted stream.
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@mariozechner/pi-ai";
import type { StreamFn } from "@mariozechner/pi-agent-core";
import type { QueuedMessage } from "../../shared/protocol";
import * as store from "../db";
import { subscribe } from "../hub";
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

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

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
  return { id, runner, contexts, rows, users, entered, release };
}

test("Stop pauses unacknowledged inputs; sendQueued claims exactly one prepared row", async () => {
  const f = fixture();
  const args = { sessionId: f.id };
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  const snapshots: QueuedMessage[][] = [];
  const off = subscribe((e) => { if (e.type === "queue" && e.sessionId === f.id) snapshots.push(e.queued); });
  const files = [{ path: "/tmp/report.txt", name: "report.txt", mimeType: "text/plain", size: 1 }];
  const images = [{ type: "image" as const, data: "aW1hZ2U=", mimeType: "image/png" }];
  try {
    await rpc("send", { ...args, text: "steer me", files, images });
    f.runner.compacting = true;
    await rpc("send", { ...args, text: "wait", mode: "steer" });
    f.runner.compacting = false;
    const [steer, followUp] = f.rows();
    expect([steer.mode, followUp.mode]).toEqual(["steer", "followUp"]);
    expect(() => rpc("sendQueued", { ...args, id: steer.id })).toThrow();
    rpc("abort", args);
    expect(f.runner.agent.hasQueuedMessages()).toBe(false);
    expect(f.rows()).toEqual([{ ...steer, paused: true }, { ...followUp, paused: true }]);
    expect(snapshots.at(-1)).toEqual(f.rows());
    expect(snapshots[0][0].paused).toBeUndefined();
    expect(() => rpc("sendQueued", { ...args, id: steer.id })).toThrow();
    f.release();
    await starting;

    await rpc("send", { ...args, text: "fresh turn" });
    await f.runner.runPromise;
    expect(f.users().map((m) => m.content)).toEqual([[{ type: "text", text: "first" }], "fresh turn"]);
    expect(f.rows().map((row) => row.id)).toEqual([steer.id, followUp.id]);

    expect(rpc("sendQueued", { ...args, id: steer.id })).toBe(true);
    expect(() => rpc("sendQueued", { ...args, id: steer.id })).toThrow();
    await f.runner.runPromise;
    expect(rpc("sendQueued", { ...args, id: steer.id })).toBe(false);
    expect(f.rows()).toEqual([{ ...followUp, paused: true }]);
    const sent = f.users().at(-1)!;
    expect(sent.files).toEqual(files);
    expect(sent.content).toEqual([{ type: "text", text: expect.stringContaining("steer me") }, ...images]);
    expect(f.contexts.at(-1)?.at(-1)).toEqual(sent.content);
    expect(f.users()).toHaveLength(3);

    rpc("cancelQueued", { ...args, id: followUp.id });
    expect(f.rows()).toEqual([]);
    expect(f.runner.agent.hasQueuedMessages()).toBe(false);
  } finally {
    off();
    f.release();
    await starting;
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
  off();
  expect(atTwo).toEqual([two.id]);
  expect(one.id).not.toBe(two.id);
  expect(f.users().slice(1).map((m) => m.content)).toEqual(["one", "two"]);
  expect(f.rows()).toEqual([]);
});

test("Stop preserves unacknowledged messages from an already-drained SDK batch", async () => {
  const f = fixture();
  const args = { sessionId: f.id };
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  await f.runner.send("keep");
  await f.runner.send("discard");
  const [keep, discard] = f.rows();
  const off = f.runner.agent.subscribe((event) => {
    if (event.type !== "message_start" || event.message.role !== "user" || event.message.content !== "keep") return;
    rpc("abort", args);
    rpc("cancelQueued", { ...args, id: discard.id });
  });
  f.release();
  await starting;
  off();
  expect(f.rows()).toEqual([{ ...keep, paused: true }]);
  expect(f.users()).toHaveLength(1);
  expect(f.contexts.flat()).not.toContain("keep");
  expect(f.contexts.flat()).not.toContain("discard");
  expect(rpc("sendQueued", { ...args, id: keep.id })).toBe(true);
  await f.runner.runPromise;
  expect(f.users().slice(1).map((m) => m.content)).toEqual(["keep"]);
  expect(f.rows()).toEqual([]);
});

test("a model error pauses pending rows, and Stop before explicit delivery makes the claim available again", async () => {
  const f = fixture("error");
  const args = { sessionId: f.id };
  const starting = f.runner.sendAndWait("first");
  await f.entered;
  await f.runner.send("next", [], [], "followUp");
  const row = f.rows()[0];
  f.release();
  await starting;
  expect(f.rows()).toEqual([{ ...row, paused: true }]);
  expect(f.runner.agent.hasQueuedMessages()).toBe(false);

  expect(rpc("sendQueued", { ...args, id: row.id })).toBe(true);
  rpc("abort", args);
  await f.runner.runPromise;
  expect(f.rows()).toEqual([{ ...row, paused: true }]);
  expect(f.users()).toHaveLength(1);
  expect(rpc("sendQueued", { ...args, id: row.id })).toBe(true);
  await f.runner.runPromise;
  expect(f.rows()).toEqual([]);
  expect(f.users().map((m) => m.content).at(-1)).toBe("next");
});
