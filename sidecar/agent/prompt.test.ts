// The rules that make the agent actually reach for memory and ask_user. They live in the system prompt and,
// because the model reads a tool's description when deciding whether to call it, in the tool descriptions too.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSystemPrompt } from "./prompt";
import * as store from "../db";
import { createAskUserTool } from "../tools/ask";
import { memoryTools } from "../tools/memory";

let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-prompt-"));
  store.openDb(dir, true);
});
afterAll(() => {
  store.closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

const prompt = (opts: { subagent?: boolean } = {}) =>
  buildSystemPrompt({ cwd: "/tmp", permissionMode: "auto", modelName: "m", mcpServers: [], ...opts });

const ctx = (autoSave: boolean): any => ({ settings: () => ({ memoryAutoSave: autoSave }) });

describe("asking the user", () => {
  test("the main agent is told to ask with the tool instead of ending on a question", () => {
    const p = prompt();
    expect(p).toContain("Never end a reply with an open question");
    expect(p).toContain("call ask_user as the last action of the turn");
  });

  test("a subagent is not told to ask, since it cannot reach the user", () => {
    expect(prompt({ subagent: true })).not.toContain("ask_user");
  });

  test("the tool's own description says the same thing", () => {
    const d = createAskUserTool({ ask: async () => null } as any).description;
    expect(d).toContain("whenever you would end your reply");
    expect(d).toContain("last action of the turn");
  });
});

describe("memory", () => {
  test("disabled memory tells the agent memory is disabled", () => {
    store.saveSettings({ memoryEnabled: false });
    expect(prompt()).toContain("Memory is disabled");
    store.saveSettings({ memoryEnabled: true });
  });
  test("enabled memory explains static memory_recall, 9 kinds, and beta journals without dynamic state", () => {
    store.saveSettings({ memoryEnabled: true, memoryJournalBeta: false });
    const p1 = prompt();
    expect(p1).toContain("memory_recall()");
    expect(p1).toContain("Official `kind` enum");
    expect(p1).not.toContain("Journals (Beta enabled)");
    store.saveSettings({ memoryJournalBeta: true });
    const p2 = prompt();
    expect(p2).toContain("Journals (Beta enabled)");
    expect(p2).toContain("journal/day/YYYY-MM-DD");
    store.saveSettings({ memoryJournalBeta: false });
  });
  test("chat gets memory_recall + search/read/write/delete; subagents get read-only without recall", () => {
    const chatTools = memoryTools(ctx(true), { readOnly: false, includeRecall: true });
    expect(chatTools.map((t) => t.name)).toEqual(["memory_recall", "memory_search", "memory_read", "memory_write", "memory_delete"]);
    const subTools = memoryTools(ctx(true), { readOnly: true, includeRecall: false });
    expect(subTools.map((t) => t.name)).toEqual(["memory_search", "memory_read"]);
    expect((subTools[1].parameters as any).required).toEqual(["ids"]);
  });
});

describe("rich web media", () => {
  test("on by default for main agent; omitted for subagents or when disabled", () => {
    expect(store.getSettings().richWebMedia).toBe(true);
    expect(prompt()).toContain("# Rich web media");
    expect(prompt({ subagent: true })).not.toContain("# Rich web media");
    store.saveSettings({ richWebMedia: false });
    expect(prompt()).not.toContain("# Rich web media");
    store.saveSettings({ richWebMedia: true });
  });
});

describe("visualizations", () => {
  test("off by default; only injects render_visual guidance for main agent when visualBeta is enabled", () => {
    store.saveSettings({ visualBeta: false });
    expect(prompt()).not.toContain("# Visualizations");
    store.saveSettings({ visualBeta: true });
    expect(prompt()).toContain("# Visualizations");
    expect(prompt()).toContain("render_visual");
    expect(prompt({ subagent: true })).not.toContain("# Visualizations");
    store.saveSettings({ visualBeta: false });
  });
});

describe("subagents", () => {
  test("off by default; only injects subagent delegation guidance for main agent when subagentsBeta is enabled", () => {
    store.saveSettings({ subagentsBeta: false });
    expect(prompt()).not.toContain("# Subagents");
    expect(prompt()).not.toContain("task tool");
    store.saveSettings({ subagentsBeta: true });
    expect(prompt()).toContain("# Subagents");
    expect(prompt()).toContain("task tool");
    expect(prompt({ subagent: true })).not.toContain("# Subagents");
    store.saveSettings({ subagentsBeta: false });
  });
});

describe("browser automation", () => {
  test("off by default; only injects browser automation guidance for main agent when browserBeta is enabled", () => {
    expect(store.getSettings().browserBeta).toBe(false);
    expect(prompt()).not.toContain("# Browser automation");
    store.saveSettings({ browserBeta: true });
    expect(prompt()).toContain("# Browser automation");
    expect(prompt()).toContain("browser_open");
    expect(prompt({ subagent: true })).not.toContain("# Browser automation");
    store.saveSettings({ browserBeta: false });
  });
});
