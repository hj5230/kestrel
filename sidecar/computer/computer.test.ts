import { afterEach, describe, expect, test } from "bun:test";
import { toolsFor } from "../agent/capabilities";
import { DEFAULT_SETTINGS } from "../db/settings-schema";
import { evaluatePermission } from "../permissions";
import { computerTools } from "../tools/computer";
import type { ToolContext } from "../tools/types";
import { computerStatus, findCuaDriver, setCuaCallerForTests } from "./driver";

const baseSettings = (patch: Partial<typeof DEFAULT_SETTINGS> = {}) => ({
  ...DEFAULT_SETTINGS,
  ...patch,
});

const toolCtx = (patch: Partial<typeof DEFAULT_SETTINGS> = {}): ToolContext => ({
  sessionId: "test-session",
  cwd: () => "/tmp",
  settings: () => baseSettings(patch),
  readFiles: new Map<string, number>(),
  setTodos: () => {},
  ask: async () => null,
  runSubagent: async () => "",
});

afterEach(() => {
  setCuaCallerForTests(null);
});

describe("computer use (Cua Driver)", () => {
  test("tools are only registered when computerBeta is enabled", () => {
    const off = toolsFor("chat", toolCtx({ computerBeta: false })).map((t) => t.name);
    expect(off).not.toContain("computer_desktop");
    expect(off).not.toContain("computer_window");
    expect(off).not.toContain("computer_act");

    const on = toolsFor("chat", toolCtx({ computerBeta: true })).map((t) => t.name);
    expect(on).toContain("computer_desktop");
    expect(on).toContain("computer_window");
    expect(on).toContain("computer_act");

    const sub = toolsFor("subagent", toolCtx({ computerBeta: true })).map((t) => t.name);
    expect(sub).not.toContain("computer_act");
  });

  test("permission gate allows read inspection and gates computer_act", () => {
    const tools = computerTools(toolCtx({ computerBeta: true }));
    const desktop = tools.find((t) => t.name === "computer_desktop")!;
    const win = tools.find((t) => t.name === "computer_window")!;
    const act = tools.find((t) => t.name === "computer_act")!;
    const permCtx = { cwd: "/tmp", dataDir: "/tmp/kestrel-data", reviewer: true };

    expect(evaluatePermission(desktop, { action: "windows" }, "auto", baseSettings(), permCtx).action).toBe("allow");
    expect(evaluatePermission(win, { pid: 100, window_id: 200 }, "auto", baseSettings(), permCtx).action).toBe("allow");

    // In auto mode with reviewer, unwhitelisted computer_act is sent to review and suggests tool whitelist entry
    const autoRes = evaluatePermission(act, { action: "click", pid: 100, element_index: 3 }, "auto", baseSettings(), permCtx);
    expect(autoRes.action).toBe("review");
    expect(autoRes.suggestion).toBe("computer_act");

    // Whitelisted computer_act is allowed in auto mode
    const wlRes = evaluatePermission(act, { action: "click", pid: 100, element_index: 3 }, "auto", baseSettings({ toolWhitelist: ["computer_act"] }), permCtx);
    expect(wlRes.action).toBe("allow");

    // In manual mode, computer_act always asks
    const manualRes = evaluatePermission(act, { action: "click", pid: 100, element_index: 3 }, "manual", baseSettings({ toolWhitelist: ["computer_act"] }), permCtx);
    expect(manualRes.action).toBe("ask");
  });

  test("computer_desktop, computer_window, and computer_act map parameters accurately to cua-driver", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    setCuaCallerForTests(async (name, args) => {
      calls.push({ name, args });
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, name }) }] };
    });

    const tools = computerTools(toolCtx({ computerBeta: true }));
    const desktop = tools.find((t) => t.name === "computer_desktop")!;
    const win = tools.find((t) => t.name === "computer_window")!;
    const act = tools.find((t) => t.name === "computer_act")!;

    await desktop.execute("1", { action: "windows", on_screen_only: true });
    await desktop.execute("2", { action: "apps" });
    await desktop.execute("3", { action: "permissions" });
    await desktop.execute("4", { action: "screenshot" });

    await win.execute("5", { pid: 42, window_id: 99, include_screenshot: false, query: "Save" });
    await win.execute("6", { pid: 42, window_id: 99, zoom: { x1: 10, y1: 20, x2: 100, y2: 200 } });

    await act.execute("7", { action: "click", pid: 42, window_id: 99, element_index: 5, modifiers: ["cmd"] });
    await act.execute("8", { action: "set_value", pid: 42, window_id: 99, element_index: 6, text: "hello" });
    await act.execute("9", { action: "invoke_menu", pid: 42, window_id: 99, menu_path: ["File", "New"] });
    await act.execute("10", { action: "launch_app", bundle_id: "com.apple.Notes" });
    await act.execute("11", { action: "hotkey", pid: 42, keys: ["cmd", "s"] });

    expect(calls).toEqual([
      { name: "list_windows", args: { on_screen_only: true } },
      { name: "list_apps", args: {} },
      { name: "check_permissions", args: { prompt: false } },
      { name: "get_desktop_state", args: {} },
      { name: "get_window_state", args: { pid: 42, window_id: 99, include_screenshot: false, include_accessibility_tree: true, query: "Save" } },
      { name: "zoom", args: { pid: 42, window_id: 99, x1: 10, y1: 20, x2: 100, y2: 200 } },
      { name: "click", args: { pid: 42, window_id: 99, element_index: 5, modifier: ["cmd"] } },
      { name: "set_value", args: { pid: 42, window_id: 99, element_index: 6, value: "hello" } },
      { name: "invoke_menu", args: { pid: 42, window_id: 99, path: ["File", "New"] } },
      { name: "launch_app", args: { bundle_id: "com.apple.Notes" } },
      { name: "hotkey", args: { pid: 42, keys: ["cmd", "s"] } },
    ]);
  });

  test("validates required action parameters and invalid binary paths cleanly", async () => {
    const tools = computerTools(toolCtx({ computerBeta: true }));
    const win = tools.find((t) => t.name === "computer_window")!;
    const act = tools.find((t) => t.name === "computer_act")!;

    await expect(win.execute("1", { pid: 1, window_id: 2, include_screenshot: false, include_accessibility_tree: false })).rejects.toThrow();
    await expect(act.execute("2", { action: "launch_app" })).rejects.toThrow("bundle_id");
    await expect(act.execute("3", { action: "invoke_menu", pid: 1, window_id: 2 })).rejects.toThrow("menu_path");

    expect(findCuaDriver("/nonexistent/path/to/cua-driver")).toBeNull();
    const bad = computerStatus("/nonexistent/path/to/cua-driver");
    expect(bad.path).toBeNull();
    expect(bad.configured).toBe(true);
  });
});
