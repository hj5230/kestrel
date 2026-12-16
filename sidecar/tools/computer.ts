// Opt-in Beta desktop automation tools backed by Cua Driver (`cua-driver`) over stdio MCP.
// Only registered when settings.computerBeta is enabled.
import { Type } from "typebox";
import { compactObj, mapComputerAction } from "../computer/actions";
import { callCuaTool, type CuaToolContent } from "../computer/driver";
import { defineTool, text, type KestrelTool, type ToolContext } from "./types";

function toToolContent(items: CuaToolContent[]): Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> {
  return items.map((c) =>
    c.type === "image"
      ? { type: "image" as const, data: c.data ?? "", mimeType: c.mimeType || "image/png" }
      : { type: "text" as const, text: c.text ?? "" },
  );
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Aborted"));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createComputerDesktopTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "computer_desktop",
    label: "Inspect desktop",
    category: "read",
    description:
      "Inspect the macOS desktop via Cua Driver: list top-level windows (pid, window_id, title, bounds), list running/installed apps, capture a full-screen screenshot, or check macOS Accessibility/Screen Recording permissions.",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("windows"),
        Type.Literal("apps"),
        Type.Literal("screenshot"),
        Type.Literal("permissions"),
      ]),
      on_screen_only: Type.Optional(Type.Boolean({ description: "For windows: only return windows on the current Space" })),
      pid: Type.Optional(Type.Integer({ description: "For windows: optional PID filter" })),
    }),
    async execute(_id, params, signal) {
      const settings = ctx.settings();
      const map: Record<string, { tool: string; args: Record<string, unknown> }> = {
        windows: { tool: "list_windows", args: compactObj({ on_screen_only: params.on_screen_only, pid: params.pid }) },
        apps: { tool: "list_apps", args: {} },
        permissions: { tool: "check_permissions", args: { prompt: false } },
        screenshot: { tool: "get_desktop_state", args: {} },
      };
      const target = map[params.action];
      const res = await callCuaTool(settings, target.tool, target.args, signal);
      return { content: toToolContent(res.content), details: { action: params.action } };
    },
  });
}

function createComputerWindowTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "computer_window",
    label: "Inspect window",
    category: "read",
    description:
      "Inspect a macOS window's accessibility element tree (with element_index refs for computer_act) and/or capture its screenshot. Optionally pass zoom {x1,y1,x2,y2} to crop a region in window screenshot pixels.",
    parameters: Type.Object({
      pid: Type.Integer({ description: "Owner process PID from computer_desktop(action='windows')" }),
      window_id: Type.Integer({ description: "CGWindowID from computer_desktop(action='windows')" }),
      include_screenshot: Type.Optional(Type.Boolean({ description: "Include a window screenshot (default true; pass false for fast AX-only re-indexing)" })),
      include_accessibility_tree: Type.Optional(Type.Boolean({ description: "Walk the AX tree (default true; pass false for fast screenshot-only)" })),
      max_dimension: Type.Optional(Type.Integer({ minimum: 320, maximum: 2880, description: "Cap screenshot long edge in pixels (default 1440)" })),
      max_elements: Type.Optional(Type.Integer({ minimum: 10, maximum: 1000, description: "Maximum AX elements to return" })),
      query: Type.Optional(Type.String({ description: "Optional substring filter over AX element labels/roles/values" })),
      zoom: Type.Optional(Type.Object({ x1: Type.Number(), y1: Type.Number(), x2: Type.Number(), y2: Type.Number() })),
    }),
    async execute(_id, params, signal) {
      const settings = ctx.settings();
      if (params.zoom) {
        const res = await callCuaTool(settings, "zoom", { pid: params.pid, window_id: params.window_id, ...params.zoom }, signal);
        return { content: toToolContent(res.content), details: { pid: params.pid, windowId: params.window_id, zoom: true } };
      }
      const includeShot = params.include_screenshot ?? true;
      const includeAx = params.include_accessibility_tree ?? true;
      if (!includeShot && !includeAx) {
        throw new Error("At least one of include_screenshot or include_accessibility_tree must be true.");
      }
      const res = await callCuaTool(
        settings,
        "get_window_state",
        compactObj({
          pid: params.pid,
          window_id: params.window_id,
          include_screenshot: includeShot,
          include_accessibility_tree: includeAx,
          max_dimension: includeShot ? (params.max_dimension ?? 1440) : undefined,
          max_elements: params.max_elements,
          query: params.query,
        }),
        signal,
      );
      return { content: toToolContent(res.content), details: { pid: params.pid, windowId: params.window_id } };
    },
  });
}

function createComputerActTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "computer_act",
    label: "Desktop action",
    category: "exec",
    description:
      "Perform an action on a native macOS app/window via Cua Driver. Defaults to background delivery (does not steal the user's mouse/focus). Prefer element_index from computer_window over raw (x, y) coordinates whenever possible.",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("click"),
        Type.Literal("double_click"),
        Type.Literal("right_click"),
        Type.Literal("drag"),
        Type.Literal("scroll"),
        Type.Literal("type_text"),
        Type.Literal("set_value"),
        Type.Literal("press_key"),
        Type.Literal("hotkey"),
        Type.Literal("invoke_menu"),
        Type.Literal("launch_app"),
        Type.Literal("bring_to_front"),
        Type.Literal("set_window_frame"),
        Type.Literal("wait"),
      ]),
      pid: Type.Optional(Type.Integer({ description: "Target app PID" })),
      window_id: Type.Optional(Type.Integer({ description: "Target CGWindowID" })),
      element_index: Type.Optional(Type.Integer({ description: "Element index from computer_window" })),
      element_token: Type.Optional(Type.String({ description: "Optional element token from computer_window" })),
      snapshot_id: Type.Optional(Type.String({ description: "Optional snapshot_id from computer_window" })),
      x: Type.Optional(Type.Number({ description: "X coordinate (window screenshot pixels, or screen points for set_window_frame)" })),
      y: Type.Optional(Type.Number({ description: "Y coordinate (window screenshot pixels, or screen points for set_window_frame)" })),
      from_zoom: Type.Optional(Type.Boolean({ description: "True if (x, y) came from a computer_window zoom crop" })),
      from_x: Type.Optional(Type.Number({ description: "Drag start X" })),
      from_y: Type.Optional(Type.Number({ description: "Drag start Y" })),
      to_x: Type.Optional(Type.Number({ description: "Drag end X" })),
      to_y: Type.Optional(Type.Number({ description: "Drag end Y" })),
      text: Type.Optional(Type.String({ description: "Text for type_text or value for set_value" })),
      key: Type.Optional(Type.String({ description: "Key name for press_key (e.g. Return, Escape, Tab)" })),
      keys: Type.Optional(Type.Array(Type.String(), { description: "Key chord for hotkey (e.g. ['cmd', 'c'])" })),
      modifiers: Type.Optional(Type.Array(Type.String(), { description: "Modifier keys for press_key or clicks (e.g. ['cmd', 'shift'])" })),
      direction: Type.Optional(Type.Union([Type.Literal("up"), Type.Literal("down"), Type.Literal("left"), Type.Literal("right")])),
      amount: Type.Optional(Type.Integer({ description: "Scroll amount" })),
      menu_path: Type.Optional(Type.Array(Type.String(), { description: "Application menu path for invoke_menu (e.g. ['File', 'New Window'])" })),
      bundle_id: Type.Optional(Type.String({ description: "Bundle ID for launch_app (e.g. com.apple.Notes)" })),
      app_name: Type.Optional(Type.String({ description: "App display name for launch_app (fallback if bundle_id omitted)" })),
      urls: Type.Optional(Type.Array(Type.String(), { description: "Files or URLs to open with launch_app" })),
      width: Type.Optional(Type.Number({ description: "Window width for set_window_frame" })),
      height: Type.Optional(Type.Number({ description: "Window height for set_window_frame" })),
      scope: Type.Optional(Type.Union([Type.Literal("window"), Type.Literal("desktop")])),
      delivery_mode: Type.Optional(Type.Union([Type.Literal("background"), Type.Literal("foreground")])),
      ms: Type.Optional(Type.Integer({ minimum: 50, maximum: 10000, description: "Milliseconds to wait (for wait action)" })),
    }),
    async execute(_id, params, signal) {
      if (params.action === "wait") {
        const ms = Math.max(50, Math.min(10_000, params.ms ?? 1000));
        await sleep(ms, signal);
        return { content: text(`Waited ${ms}ms`), details: { action: params.action, ms } };
      }
      const { tool, args } = mapComputerAction(params);
      const res = await callCuaTool(ctx.settings(), tool, args, signal);
      return { content: toToolContent(res.content), details: { action: params.action, pid: params.pid, windowId: params.window_id } };
    },
  });
}

export function computerTools(ctx: Pick<ToolContext, "settings">): KestrelTool[] {
  return [createComputerDesktopTool(ctx), createComputerWindowTool(ctx), createComputerActTool(ctx)];
}
