// Opt-in Beta browser automation tools backed by an installed Chromium-based browser over native CDP.
// Only registered when settings.browserBeta is enabled.
import { Type } from "typebox";
import { clickNode, fillNode, hoverNode, navigateHistory, pressKey, readPageMeta, scrollPage, selectOption, sleep, validateBrowserUrl, waitForSettle } from "../browser/actions";
import { closeTab, ensurePage, getTabRef, listTabs, setTabRefs } from "../browser/manager";
import { captureSnapshot } from "../browser/snapshot";
import { defineTool, text, type KestrelTool, type ToolContext } from "./types";

function formatSnapshot(url: string, title: string, targetId: string, snap: { text: string; truncated: boolean; refCount: number }) {
  const header = `URL: ${url}\nTitle: ${title || "(untitled)"}\nTab: ${targetId}\nInteractive refs: ${snap.refCount}\n\n`;
  const body = snap.text || "(empty page)";
  return header + body + (snap.truncated ? "\n\n[Snapshot truncated; narrow max_chars or scroll to inspect more]" : "");
}

function createBrowserOpenTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "browser_open",
    label: "Open in browser",
    category: "network",
    description:
      "Open an http/https URL in the browser (current tab or a new tab), wait for load, and return a compact accessibility snapshot with @e1/@e2 refs for interactive elements.",
    parameters: Type.Object({
      url: Type.String({ description: "http:// or https:// URL to open" }),
      new_tab: Type.Optional(Type.Boolean({ description: "Open in a new tab instead of reusing the active tab" })),
      tab_id: Type.Optional(Type.String({ description: "Existing tab ID to navigate" })),
      wait_ms: Type.Optional(Type.Integer({ minimum: 0, maximum: 10000, description: "Extra settle wait after load (default 500ms)" })),
    }),
    async execute(_id, params, signal) {
      const url = validateBrowserUrl(params.url);
      const { client, targetId, sessionId } = await ensurePage(ctx.settings(), { tabId: params.tab_id, newTab: params.new_tab, signal });
      const loadDone = client.waitFor((ev) => ev.sessionId === sessionId && ev.method === "Page.loadEventFired", 20_000, signal);
      const nav = await client.send<{ errorText?: string }>("Page.navigate", { url }, { sessionId, signal });
      if (nav?.errorText) throw new Error(`Navigation failed: ${nav.errorText}`);
      await loadDone;
      await sleep(params.wait_ms ?? 500, signal);
      const meta = await readPageMeta(client, sessionId, signal);
      const snap = await captureSnapshot(client, sessionId, { signal });
      setTabRefs(targetId, snap.refs);
      return {
        content: text(formatSnapshot(meta.url, meta.title, targetId, snap)),
        details: { url: meta.url, title: meta.title, tabId: targetId, refs: snap.refCount },
      };
    },
  });
}

function createBrowserSnapshotTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "browser_snapshot",
    label: "Browser snapshot",
    category: "read",
    description:
      "Read the active browser tab's compact accessibility tree with fresh @e1/@e2 refs for interactive elements (links, buttons, inputs, selects). Call after browser_act when the page changes.",
    parameters: Type.Object({
      tab_id: Type.Optional(Type.String({ description: "Tab ID (defaults to active tab)" })),
      max_chars: Type.Optional(Type.Integer({ minimum: 1000, maximum: 40000 })),
    }),
    async execute(_id, params, signal) {
      const { client, targetId, sessionId } = await ensurePage(ctx.settings(), { tabId: params.tab_id, signal });
      const meta = await readPageMeta(client, sessionId, signal);
      const snap = await captureSnapshot(client, sessionId, { maxChars: params.max_chars, signal });
      setTabRefs(targetId, snap.refs);
      return {
        content: text(formatSnapshot(meta.url, meta.title, targetId, snap)),
        details: { url: meta.url, title: meta.title, tabId: targetId, refs: snap.refCount },
      };
    },
  });
}

function createBrowserActTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "browser_act",
    label: "Browser action",
    category: "exec",
    description:
      "Interact with the active browser page: click, fill (replace text), type (append text), select, hover on a @eN ref from browser_snapshot, or press a key, scroll, go back/forward, reload, or wait.",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("click"),
        Type.Literal("fill"),
        Type.Literal("type"),
        Type.Literal("press"),
        Type.Literal("select"),
        Type.Literal("hover"),
        Type.Literal("scroll"),
        Type.Literal("back"),
        Type.Literal("forward"),
        Type.Literal("reload"),
        Type.Literal("wait"),
      ]),
      ref: Type.Optional(Type.String({ description: "Element ref from browser_snapshot, e.g. @e3 (required for click/fill/type/select/hover)" })),
      text: Type.Optional(Type.String({ description: "Text for fill/type, or option value/label for select" })),
      key: Type.Optional(Type.String({ description: "Key name for press, e.g. Enter, Escape, Tab, ArrowDown" })),
      direction: Type.Optional(Type.Union([Type.Literal("up"), Type.Literal("down")])),
      amount: Type.Optional(Type.Integer({ minimum: 50, maximum: 4000, description: "Pixels to scroll (default 600)" })),
      ms: Type.Optional(Type.Integer({ minimum: 50, maximum: 10000, description: "Milliseconds to wait (for wait action)" })),
      tab_id: Type.Optional(Type.String({ description: "Tab ID (defaults to active tab)" })),
    }),
    async execute(_id, params, signal) {
      const { client, targetId, sessionId } = await ensurePage(ctx.settings(), { tabId: params.tab_id, signal });
      const requireRef = () => {
        if (!params.ref) throw new Error(`Action "${params.action}" requires ref (e.g. "@e1") from browser_snapshot.`);
        const nodeId = getTabRef(targetId, params.ref);
        if (nodeId === undefined) throw new Error(`Unknown ref ${params.ref}. Run browser_snapshot first to get current refs.`);
        return nodeId;
      };

      let note = "";
      switch (params.action) {
        case "click":
          await clickNode(client, sessionId, requireRef(), signal);
          await waitForSettle(client, sessionId, 450, signal);
          note = `Clicked ${params.ref}`;
          break;
        case "hover":
          await hoverNode(client, sessionId, requireRef(), signal);
          note = `Hovered ${params.ref}`;
          break;
        case "fill":
          await fillNode(client, sessionId, requireRef(), params.text ?? "", true, signal);
          note = `Filled ${params.ref}`;
          break;
        case "type":
          await fillNode(client, sessionId, requireRef(), params.text ?? "", false, signal);
          note = `Typed into ${params.ref}`;
          break;
        case "select": {
          const picked = await selectOption(client, sessionId, requireRef(), params.text ?? "", signal);
          note = `Selected ${JSON.stringify(picked)} on ${params.ref}`;
          break;
        }
        case "press":
          if (!params.key) throw new Error('Action "press" requires key (e.g. "Enter").');
          await pressKey(client, sessionId, params.key, signal);
          await waitForSettle(client, sessionId, 350, signal);
          note = `Pressed ${params.key}`;
          break;
        case "scroll":
          await scrollPage(client, sessionId, params.direction ?? "down", params.amount ?? 600, signal);
          note = `Scrolled ${params.direction ?? "down"} ${params.amount ?? 600}px`;
          break;
        case "back":
          await navigateHistory(client, sessionId, -1, signal);
          await waitForSettle(client, sessionId, 500, signal);
          note = "Navigated back";
          break;
        case "forward":
          await navigateHistory(client, sessionId, 1, signal);
          await waitForSettle(client, sessionId, 500, signal);
          note = "Navigated forward";
          break;
        case "reload":
          await client.send("Page.reload", undefined, { sessionId, signal });
          await waitForSettle(client, sessionId, 600, signal);
          note = "Reloaded page";
          break;
        case "wait":
          await sleep(params.ms ?? 1000, signal);
          note = `Waited ${params.ms ?? 1000}ms`;
          break;
      }

      const meta = await readPageMeta(client, sessionId, signal);
      return {
        content: text(`${note}\nURL: ${meta.url}\nTitle: ${meta.title || "(untitled)"}\n(Call browser_snapshot if you need updated refs or page text.)`),
        details: { action: params.action, ref: params.ref, url: meta.url, title: meta.title, tabId: targetId },
      };
    },
  });
}

function createBrowserScreenshotTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "browser_screenshot",
    label: "Browser screenshot",
    category: "read",
    description:
      "Capture a JPEG screenshot of the active browser tab so you can inspect visual layout, charts, or UI state. Prefer browser_snapshot for text/DOM inspection to save tokens.",
    parameters: Type.Object({
      full_page: Type.Optional(Type.Boolean({ description: "Capture the full scrollable page instead of the viewport" })),
      tab_id: Type.Optional(Type.String({ description: "Tab ID (defaults to active tab)" })),
    }),
    async execute(_id, params, signal) {
      const { client, targetId, sessionId } = await ensurePage(ctx.settings(), { tabId: params.tab_id, signal });
      const meta = await readPageMeta(client, sessionId, signal);
      const { data } = await client.send<{ data: string }>(
        "Page.captureScreenshot",
        { format: "jpeg", quality: 80, ...(params.full_page ? { captureBeyondViewport: true } : {}) },
        { sessionId, signal },
      );
      return {
        content: [
          { type: "text", text: `Screenshot captured\nURL: ${meta.url}\nTitle: ${meta.title || "(untitled)"}\nTab: ${targetId}` },
          { type: "image", data, mimeType: "image/jpeg" },
        ],
        details: { url: meta.url, title: meta.title, tabId: targetId, fullPage: !!params.full_page },
      };
    },
  });
}

function createBrowserTabsTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "browser_tabs",
    label: "Browser tabs",
    category: "network",
    description: "List open browser tabs, switch the active tab, or close a tab.",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("switch"), Type.Literal("close")]),
      tab_id: Type.Optional(Type.String({ description: "Target tab ID (required for switch and close)" })),
    }),
    async execute(_id, params, signal) {
      if (params.action === "switch") {
        if (!params.tab_id) throw new Error('Action "switch" requires tab_id.');
        await ensurePage(ctx.settings(), { tabId: params.tab_id, signal });
      } else if (params.action === "close") {
        if (!params.tab_id) throw new Error('Action "close" requires tab_id.');
        await closeTab(ctx.settings(), params.tab_id, signal);
      }
      const tabs = await listTabs(ctx.settings(), signal);
      const summary = tabs.length
        ? tabs.map((t) => `${t.active ? "* " : "  "}[${t.id}] ${t.title} — ${t.url}`).join("\n")
        : "(no open tabs)";
      return { content: text(summary), details: { tabs } };
    },
  });
}

function createBrowserEvalTool(ctx: Pick<ToolContext, "settings">): KestrelTool {
  return defineTool({
    name: "browser_eval",
    label: "Browser JS eval",
    category: "exec",
    description:
      "Evaluate a JavaScript expression in the active browser tab and return its JSON-serialized value. Use when browser_snapshot does not expose the structured data you need.",
    parameters: Type.Object({
      expression: Type.String({ description: "JavaScript expression to evaluate (awaited if it returns a Promise)" }),
      tab_id: Type.Optional(Type.String({ description: "Tab ID (defaults to active tab)" })),
    }),
    async execute(_id, params, signal) {
      const { client, targetId, sessionId } = await ensurePage(ctx.settings(), { tabId: params.tab_id, signal });
      const res = await client.send<{ result?: { value?: unknown; description?: string; type?: string }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>(
        "Runtime.evaluate",
        { expression: params.expression, returnByValue: true, awaitPromise: true },
        { sessionId, signal },
      );
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "JavaScript evaluation error");
      }
      const val = res.result?.value;
      const out = val === undefined ? (res.result?.description ?? "undefined") : typeof val === "string" ? val : JSON.stringify(val, null, 2);
      const truncated = out.length > 16_000;
      return {
        content: text(truncated ? out.slice(0, 16_000) + `\n\n[Truncated: ${out.length - 16_000} more characters]` : out),
        details: { tabId: targetId, chars: out.length, truncated },
      };
    },
  });
}

export function browserTools(ctx: Pick<ToolContext, "settings">): KestrelTool[] {
  return [
    createBrowserOpenTool(ctx),
    createBrowserSnapshotTool(ctx),
    createBrowserActTool(ctx),
    createBrowserScreenshotTool(ctx),
    createBrowserTabsTool(ctx),
    createBrowserEvalTool(ctx),
  ];
}
