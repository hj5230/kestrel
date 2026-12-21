// Tests browserBeta gating, URL scheme safety, permission evaluation, and live CDP interaction against local Chrome.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./db";
import { closeSettingsFile } from "./db/settings-file";
import { toolsFor } from "./agent/capabilities";
import { validateBrowserUrl } from "./browser/actions";
import { findBrowserBinary, setBrowserDataDir, shutdownBrowser } from "./browser/manager";
import { evaluatePermission } from "./permissions";
import { browserTools } from "./tools/browser";
import type { ToolContext } from "./tools/types";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-browser-test-"));

const makeCtx = (): ToolContext => ({
  sessionId: "s_browser",
  cwd: () => dir,
  settings: () => store.getSettings(),
  readFiles: new Map(),
  setTodos: () => {},
  runSubagent: async () => "",
  ask: async () => null,
});

beforeAll(() => {
  store.openDb(dir, true);
  setBrowserDataDir(dir);
});

afterAll(async () => {
  shutdownBrowser();
  closeSettingsFile();
  store.db.close();
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

describe("browserBeta gating & security", () => {
  test("off by default; registers 6 browser tools only for chat when enabled", () => {
    expect(store.getSettings().browserBeta).toBe(false);
    expect(toolsFor("chat", makeCtx()).some((t) => t.name.startsWith("browser_"))).toBe(false);
    store.saveSettings({ browserBeta: true });
    const chatNames = toolsFor("chat", makeCtx()).map((t) => t.name);
    for (const name of ["browser_open", "browser_snapshot", "browser_act", "browser_screenshot", "browser_tabs", "browser_eval"]) {
      expect(chatNames).toContain(name);
    }
    expect(toolsFor("subagent", makeCtx()).some((t) => t.name.startsWith("browser_"))).toBe(false);
    store.saveSettings({ browserBeta: false });
  });

  test("validateBrowserUrl allows http/https and blocks dangerous schemes", () => {
    expect(validateBrowserUrl("example.com/path")).toBe("https://example.com/path");
    expect(validateBrowserUrl("http://127.0.0.1:8080/test")).toBe("http://127.0.0.1:8080/test");
    expect(() => validateBrowserUrl("file:///etc/passwd")).toThrow("Blocked URL scheme");
    expect(() => validateBrowserUrl("chrome://settings")).toThrow("Blocked URL scheme");
    expect(() => validateBrowserUrl("javascript:alert(1)")).toThrow("Blocked URL scheme");
    expect(() => validateBrowserUrl("data:text/html,hi")).toThrow("Blocked URL scheme");
  });

  test("permissions gate mutating browser tools and respect toolWhitelist in auto mode", () => {
    const tools = new Map(browserTools(makeCtx()).map((t) => [t.name, t]));
    const ctx = { cwd: dir, dataDir: dir, reviewer: false };
    const snap = evaluatePermission(tools.get("browser_snapshot")!, {}, "auto", store.getSettings(), ctx);
    expect(snap.action).toBe("allow");
    const act = evaluatePermission(tools.get("browser_act")!, { action: "click", ref: "@e1" }, "auto", store.getSettings(), ctx);
    expect(act.action).toBe("ask");
    expect(act.suggestion).toBe("browser_act");
    const allowed = evaluatePermission(
      tools.get("browser_act")!,
      { action: "click", ref: "@e1" },
      "auto",
      { ...store.getSettings(), toolWhitelist: ["browser_act"] },
      ctx,
    );
    expect(allowed.action).toBe("allow");
  });
});

const hasChrome = !!findBrowserBinary();

describe.if(hasChrome)("live local Chrome CDP end-to-end", () => {
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl = "";

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/second") {
          return new Response("<!doctype html><title>Second Page</title><h1>Second Tab</h1><p>Loaded cleanly</p>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return new Response(
          `<!doctype html>
          <html><head><title>Kestrel Browser Fixture</title></head>
          <body>
            <h1>Interactive Test</h1>
            <label for="name">Your Name</label>
            <input id="name" aria-label="Your Name" type="text" />
            <label for="plan">Plan</label>
            <select id="plan" aria-label="Plan">
              <option value="free">Free</option>
              <option value="pro">Pro</option>
            </select>
            <button id="go" type="button">Submit Form</button>
            <div id="out" role="status">Waiting</div>
            <script>
              document.getElementById('go').addEventListener('click', () => {
                const name = document.getElementById('name').value;
                const plan = document.getElementById('plan').value;
                document.getElementById('out').textContent = 'Submitted: ' + name + ' (' + plan + ')';
              });
            </script>
          </body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      },
    });
    baseUrl = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    shutdownBrowser();
    server?.stop(true);
  });

  test("opens page, snapshots AXTree refs, fills/selects/clicks, evaluates JS, captures JPEG screenshot, and manages tabs", async () => {
    store.saveSettings({ browserBeta: true, browserMode: "managed", browserHeadless: true });
    const tools = new Map(browserTools(makeCtx()).map((t) => [t.name, t]));

    const opened = await tools.get("browser_open")!.execute("c1", { url: baseUrl, wait_ms: 200 });
    const snapText = (opened.content[0] as any).text as string;
    expect(snapText).toContain("Title: Kestrel Browser Fixture");
    expect(snapText).toContain("Interactive Test");

    const inputRef = snapText.match(/textbox "Your Name" \[(@e\d+)/)?.[1];
    const selectRef = snapText.match(/combobox "Plan" \[(@e\d+)/)?.[1];
    const buttonRef = snapText.match(/button "Submit Form" \[(@e\d+)/)?.[1];
    expect(inputRef).toBeTruthy();
    expect(selectRef).toBeTruthy();
    expect(buttonRef).toBeTruthy();

    await tools.get("browser_act")!.execute("c2", { action: "fill", ref: inputRef, text: "Alice" });
    await tools.get("browser_act")!.execute("c3", { action: "select", ref: selectRef, text: "Pro" });
    await tools.get("browser_act")!.execute("c4", { action: "click", ref: buttonRef });

    const after = await tools.get("browser_snapshot")!.execute("c5", {});
    expect((after.content[0] as any).text).toContain("Submitted: Alice (pro)");

    const evalRes = await tools.get("browser_eval")!.execute("c6", { expression: "document.getElementById('out').textContent" });
    expect((evalRes.content[0] as any).text).toBe("Submitted: Alice (pro)");

    const shot = await tools.get("browser_screenshot")!.execute("c7", {});
    const img = shot.content.find((c) => c.type === "image") as any;
    expect(img?.mimeType).toBe("image/jpeg");
    expect(img?.data?.startsWith("/9j/")).toBe(true);

    const second = await tools.get("browser_open")!.execute("c8", { url: `${baseUrl}/second`, new_tab: true, wait_ms: 150 });
    expect((second.content[0] as any).text).toContain("Second Page");
    const secondTabId = (second.details as any).tabId;

    const tabs = await tools.get("browser_tabs")!.execute("c9", { action: "list" });
    expect((tabs.details as any).tabs.length).toBeGreaterThanOrEqual(2);
    await tools.get("browser_tabs")!.execute("c10", { action: "close", tab_id: secondTabId });
  }, 30_000);
});
