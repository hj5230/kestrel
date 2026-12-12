import { describe, expect, test } from "bun:test";
import { toolsFor } from "../agent/capabilities";
import { DEFAULT_SETTINGS } from "../db/settings";
import { evaluatePermission } from "../permissions";
import { createRenderVisualTool, normalizeVisualLibs } from "./visual";

describe("render_visual tool", () => {
  test("normalizeVisualLibs always includes tailwind and auto-detects echarts/mermaid", () => {
    expect(normalizeVisualLibs(undefined, "<div>hello</div>")).toEqual(["tailwind"]);
    expect(normalizeVisualLibs(["unknown", "echarts"], "<div>chart</div>")).toEqual(["tailwind", "echarts"]);
    expect(normalizeVisualLibs([], "<script>echarts.init(el)</script>")).toEqual(["tailwind", "echarts"]);
    expect(normalizeVisualLibs([], '<pre class="mermaid">graph TD; A-->B</pre>')).toEqual(["tailwind", "mermaid"]);
  });

  test("execute validates html and returns VisualDetails", async () => {
    const tool = createRenderVisualTool();
    await expect(tool.execute("id1", { title: "Empty", html: "   " })).rejects.toThrow("cannot be empty");
    await expect(tool.execute("id2", { title: "Huge", html: "a".repeat(160_001) })).rejects.toThrow("too large");

    const res = await tool.execute("id3", {
      title: "Mortgage comparison",
      html: '<div id="c" style="height:300px"></div><script>echarts.init(c)</script>',
      height: 360,
    });
    expect(res.details).toEqual({
      title: "Mortgage comparison",
      html: '<div id="c" style="height:300px"></div><script>echarts.init(c)</script>',
      libs: ["tailwind", "echarts"],
      height: 360,
    });
  });

  test("gated behind visualBeta and subagentsBeta (off by default); chat-only and auto-allowed", () => {
    const mkCtx = (patch: Partial<typeof DEFAULT_SETTINGS> = {}): any => ({
      sessionId: "s1",
      cwd: () => "/tmp",
      settings: () => ({ ...DEFAULT_SETTINGS, ...patch }),
      readFiles: new Map(),
      setTodos: () => {},
      runSubagent: async () => "",
      ask: async () => null,
    });
    expect(toolsFor("chat", mkCtx()).find((t) => t.name === "render_visual")).toBeUndefined();
    expect(toolsFor("chat", mkCtx()).find((t) => t.name === "task")).toBeUndefined();

    const visual = toolsFor("chat", mkCtx({ visualBeta: true })).find((t) => t.name === "render_visual");
    expect(visual).toBeDefined();
    expect(toolsFor("subagent", mkCtx({ visualBeta: true })).find((t) => t.name === "render_visual")).toBeUndefined();

    const task = toolsFor("chat", mkCtx({ subagentsBeta: true })).find((t) => t.name === "task");
    expect(task).toBeDefined();
    expect(toolsFor("subagent", mkCtx({ subagentsBeta: true })).find((t) => t.name === "task")).toBeUndefined();

    const perm = evaluatePermission(visual!, { title: "Chart", html: "<div/>" }, "manual", DEFAULT_SETTINGS, {
      cwd: "/tmp",
      dataDir: "/tmp/data",
      reviewer: false,
    });
    expect(perm.action).toBe("allow");
  });
});
