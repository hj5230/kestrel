// Retry continues from the preserved trace by sending a "Continue" user message instead of rewinding.
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@mariozechner/pi-ai";
import type { StreamFn } from "@mariozechner/pi-agent-core";
import * as store from "../db";
import { createSession } from "../sessions";
import { sessionHandlers } from "../rpc/sessions";
import { getRunner } from "./runner";

let dir: string;
const caller = { remote: false };
const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-retry-"));
  store.openDb(dir, true);
  store.upsertProvider({ id: "retry-fixture", kind: "openai-compatible", name: "Fixture", baseUrl: "http://127.0.0.1:1", apiKey: "fixture", headers: {}, enabled: true, createdAt: Date.now() });
  store.upsertModel({ providerId: "retry-fixture", id: "fixture", name: "Fixture", contextWindow: 100000, maxTokens: 4096, reasoning: false, vision: true, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, enabled: true });
});

afterAll(() => {
  store.closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("chat.retry keeps mid-turn trace and sends a Continue user message", async () => {
  const { id } = createSession({ cwd: dir, providerId: "retry-fixture", modelId: "fixture" });
  store.updateSession(id, { title: "Retry fixture" });
  const runner = getRunner(id);

  // Seed a mid-turn trace: user prompt, tool call, tool result, and a 500 error with partial progress.
  const seeded = [
    { role: "user", content: "Inspect the project", timestamp: 1 },
    { role: "assistant", content: [{ type: "toolCall", id: "tc_1", name: "ls", arguments: { path: "." } }], api: "openai-completions", provider: "retry-fixture", model: "fixture", usage: emptyUsage(), stopReason: "toolUse", timestamp: 2 },
    { role: "toolResult", toolCallId: "tc_1", toolName: "ls", content: [{ type: "text", text: "README.md" }], isError: false, timestamp: 3 },
    { role: "assistant", content: [{ type: "text", text: "Halfway note" }], api: "openai-completions", provider: "retry-fixture", model: "fixture", usage: emptyUsage(), stopReason: "error", errorMessage: "HTTP 500: upstream failed", timestamp: 4 },
  ] as any[];
  for (const m of seeded) store.appendMessage(id, m);
  runner.reloadFromDb();

  let seenRoles: string[] = [];
  let seenLastUser: unknown;
  runner.agent.streamFn = (async (model, context) => {
    seenRoles = context.messages.map((m) => m.role);
    seenLastUser = context.messages.at(-1);
    const reply: AssistantMessage = {
      role: "assistant",
      content: [{ type: "text", text: "Resumed and finished." }],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: emptyUsage(),
      stopReason: "stop",
      timestamp: Date.now(),
    };
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "done", reason: "stop", message: reply });
    return stream;
  }) satisfies StreamFn;

  await sessionHandlers["chat.retry"]({ sessionId: id }, caller);
  await runner.runPromise;

  const stored = store.loadMessages(id).map((s) => s.message);
  expect(stored.map((m) => m.role)).toEqual(["user", "assistant", "toolResult", "assistant", "user", "assistant"]);
  expect((stored[4] as any).content).toBe("Continue");
  expect((stored[5] as any).content).toEqual([{ type: "text", text: "Resumed and finished." }]);
  expect(seenRoles).toEqual(["user", "assistant", "toolResult", "assistant", "user"]);
  expect((seenLastUser as any)?.content).toBe("Continue");
});

test("chat.retry throws when the session has no messages", async () => {
  const { id } = createSession({ cwd: dir, providerId: "retry-fixture", modelId: "fixture" });
  await expect(sessionHandlers["chat.retry"]({ sessionId: id }, caller)).rejects.toThrow("Nothing to retry");
});
