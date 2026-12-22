// End-to-end tests for input prediction via the standard child SessionRunner (`profile: "predictor"` + `submit_suggestions` tool).
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@mariozechner/pi-ai";
import type { StreamFn } from "@mariozechner/pi-agent-core";
import * as store from "../db";
import { subscribe } from "../hub";
import { createSession } from "../sessions";
import { normalizeSuggestions } from "../tools/suggestions";
import { dropRunner, getRunner, sessionDetail } from "./runner";
import { generateSuggestions } from "./suggestions";

let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-suggestions-"));
  store.openDb(dir, true);
  store.upsertProvider({
    id: "pred-fixture",
    kind: "openai-compatible",
    name: "Fixture",
    baseUrl: "http://127.0.0.1:1",
    apiKey: "fixture",
    headers: {},
    enabled: true,
    createdAt: Date.now(),
  });
  store.upsertModel({
    providerId: "pred-fixture",
    id: "chat-model",
    name: "Chat Model",
    contextWindow: 128000,
    maxTokens: 4096,
    reasoning: false,
    vision: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    enabled: true,
  });
  store.upsertModel({
    providerId: "pred-fixture",
    id: "fast-pred",
    name: "Fast Predictor",
    contextWindow: 128000,
    maxTokens: 2048,
    reasoning: false,
    vision: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    enabled: true,
  });
});

afterAll(() => {
  store.closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

function makeReplyStream(model: any, content: AssistantMessage["content"]): ReturnType<StreamFn> {
  const msg: AssistantMessage = {
    role: "assistant",
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: Date.now(),
    stopReason: content.some((c) => c.type === "toolCall") ? "toolUse" : "stop",
    usage: { input: 10, output: 8, cacheRead: 0, cacheWrite: 0, totalTokens: 18, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  const stream = createAssistantMessageEventStream();
  stream.push({ type: "done", reason: msg.stopReason as any, message: msg });
  return stream;
}

test("suggestionsBeta defaults to true and normalizeSuggestions cleans numbering, quotes, and duplicates", () => {
  expect(store.getSettings().suggestionsBeta).toBe(true);
  expect(
    normalizeSuggestions([
      "1. “帮我跑一下单元测试”",
      "2) 帮我跑一下单元测试",
      "- 再对比一下两套轮胎衰竭曲线",
      "• 把结论整理成表格",
      "第四条应该被截断",
    ]),
  ).toEqual(["帮我跑一下单元测试", "再对比一下两套轮胎衰竭曲线", "把结论整理成表格"]);
});

test("predictor runs immediately once per turn, persists suggestions in session DB across restarts, and clears on history update", async () => {
  store.saveSettings({ suggestionsBeta: true, suggestionModel: "pred-fixture::fast-pred" });
  const { id } = createSession({ cwd: dir, providerId: "pred-fixture", modelId: "chat-model" });
  store.updateSession(id, { title: "F1 strategy" });
  const runner = getRunner(id);

  const events: Array<{ sessionId: string; suggestions: string[] }> = [];
  const unsub = subscribe((e) => {
    if (e.type === "suggestions_updated" && e.sessionId === id) {
      events.push({ sessionId: e.sessionId, suggestions: e.suggestions });
    }
  });

  const attachMocks = (r: ReturnType<typeof getRunner>) => {
    r.agent.streamFn = (async (model) =>
      makeReplyStream(model, [{ type: "text", text: "铃鹿 100% 建议采用黄-白-白两停策略。" }])) satisfies StreamFn;
    let predStep = 0;
    (r as any).customPredictorStreamFn = (async (model, ctx) => {
      seenPredictorModels.push(`${model.provider}::${model.id}`);
      seenToolNames.push((ctx.tools ?? []).map((t) => t.name));
      predStep++;
      if (predStep % 2 === 1) {
        predictorRuns++;
        return makeReplyStream(model, [
          {
            type: "toolCall",
            id: `tc-${predStep}`,
            name: "submit_suggestions",
            arguments: {
              suggestions: [
                "如果第 18 圈出安全车怎么调整？",
                "红胎起步抓地力优势能追几秒？",
                "给我每一段的圈速目标表",
              ],
            },
          },
        ]);
      }
      return makeReplyStream(model, [{ type: "text", text: "Done." }]);
    }) satisfies StreamFn;
  };

  const seenPredictorModels: string[] = [];
  const seenToolNames: string[][] = [];
  let predictorRuns = 0;
  attachMocks(runner);

  try {
    await runner.sendAndWait("日本站 100% 长度怎么排进站策略？");
    const predicted = await generateSuggestions(runner);
    expect(predicted).toEqual([
      "如果第 18 圈出安全车怎么调整？",
      "红胎起步抓地力优势能追几秒？",
      "给我每一段的圈速目标表",
    ]);
    expect(seenPredictorModels[0]).toBe("pred-fixture::fast-pred");
    expect(seenToolNames[0]).toEqual(["submit_suggestions"]);
    expect(predictorRuns).toBe(1);
    expect(store.getSession(id)?.suggestions).toEqual(predicted);
    expect(sessionDetail(id).suggestions).toEqual(predicted);

    // Simulate sidecar restart / cold sessionDetail lookup: persisted suggestions load straight from DB with 0 extra LLM calls.
    dropRunner(id);
    expect(sessionDetail(id).suggestions).toEqual(predicted);
    expect(predictorRuns).toBe(1);

    // Ephemeral child predictor session is cleaned up so only the main session remains in DB.
    const childLeft = store.db.query("SELECT COUNT(*) AS n FROM sessions WHERE parent_id = ?").get(id) as { n: number };
    expect(childLeft.n).toBe(0);

    // Turning suggestionsBeta off hides suggestions from sessionDetail without losing stored session data.
    store.saveSettings({ suggestionsBeta: false });
    expect(sessionDetail(id).suggestions).toEqual([]);
    store.saveSettings({ suggestionsBeta: true });
    expect(sessionDetail(id).suggestions).toEqual(predicted);

    // Re-hydrate runner, verify sending a new prompt clears stored suggestions immediately, and automatic post-turn trigger regenerates once.
    const runner2 = getRunner(id);
    attachMocks(runner2);
    (runner2 as any).enableAutoSuggestionsInTest = true;
    const autoArrived = new Promise<string[]>((resolve) => {
      const off = subscribe((e) => {
        if (e.type === "suggestions_updated" && e.sessionId === id && e.suggestions.length > 0) {
          off();
          resolve(e.suggestions);
        }
      });
    });
    await runner2.sendAndWait("继续说说湿地胎切换时机");
    expect(events.some((e) => e.suggestions.length === 0)).toBe(true);
    const autoSuggestions = await autoArrived;
    expect(autoSuggestions).toEqual(predicted);
    expect(predictorRuns).toBe(2);
    expect(store.getSession(id)?.suggestions).toEqual(predicted);
  } finally {
    unsub();
  }
});
