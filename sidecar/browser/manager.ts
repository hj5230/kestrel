// Discovers and drives an already-installed Chromium-based browser (Chrome, Edge, Brave, Arc, Chromium)
// via CDP without bundling Chromium. Supports two modes:
//  - "managed": launches installed Chrome with an isolated Kestrel profile (--user-data-dir, --remote-debugging-port=0)
//  - "attach": connects to an already-running Chrome via DevToolsActivePort (chrome://inspect/#remote-debugging)
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppSettings } from "../../shared/protocol";
import { expandHome, which } from "../env";
import { logger } from "../log";
import { CdpClient } from "./cdp";

const log = logger("browser");

const MAC_BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Arc.app/Contents/MacOS/Arc",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];

const ACTIVE_PORT_DIRS = [
  path.join(os.homedir(), "Library/Application Support/Google/Chrome"),
  path.join(os.homedir(), "Library/Application Support/Google/Chrome Canary"),
  path.join(os.homedir(), "Library/Application Support/BraveSoftware/Brave-Browser"),
  path.join(os.homedir(), "Library/Application Support/Microsoft Edge"),
  path.join(os.homedir(), "Library/Application Support/Chromium"),
  path.join(os.homedir(), ".config/google-chrome"),
  path.join(os.homedir(), ".config/chromium"),
];

export function findBrowserBinary(configured?: string): string | null {
  const custom = configured?.trim();
  if (custom) {
    const resolved = expandHome(custom);
    return fs.existsSync(resolved) ? resolved : null;
  }
  for (const candidate of MAC_BROWSERS) if (fs.existsSync(candidate)) return candidate;
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const found = which(bin);
    if (found) return found;
  }
  return null;
}

export function findActiveDevToolsUrl(): string | null {
  for (const dir of ACTIVE_PORT_DIRS) {
    const file = path.join(dir, "DevToolsActivePort");
    if (!fs.existsSync(file)) continue;
    try {
      const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
      const port = Number(lines[0]);
      const wsPath = lines[1]?.trim();
      if (Number.isInteger(port) && port > 0 && wsPath?.startsWith("/")) {
        return `ws://127.0.0.1:${port}${wsPath}`;
      }
    } catch {}
  }
  return null;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export interface PageHandle {
  client: CdpClient;
  targetId: string;
  sessionId: string;
}

let client: CdpClient | null = null;
let child: ChildProcess | null = null;
let connectedKey = "";
let activeTargetId: string | null = null;
const sessions = new Map<string, string>(); // targetId -> sessionId
const tabRefs = new Map<string, Map<string, number>>(); // targetId -> (@eN -> backendDOMNodeId)
let profileRoot = path.join(os.homedir(), "Library/Application Support/site.hj5230.kestrel");

export function setBrowserDataDir(dir: string) {
  profileRoot = dir;
}

function resetState() {
  sessions.clear();
  tabRefs.clear();
  activeTargetId = null;
  connectedKey = "";
}

export function shutdownBrowser() {
  const c = client;
  client = null;
  const proc = child;
  child = null;
  resetState();
  c?.close();
  if (proc && !proc.killed) {
    try { proc.kill("SIGTERM"); } catch {}
  }
}

function readDevToolsFile(profileDir: string): string | null {
  const file = path.join(profileDir, "DevToolsActivePort");
  if (!fs.existsSync(file)) return null;
  try {
    const [portStr, wsPath] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
    const port = Number(portStr);
    if (Number.isInteger(port) && port > 0 && wsPath?.startsWith("/")) return `ws://127.0.0.1:${port}${wsPath}`;
  } catch {}
  return null;
}

async function launchManaged(binary: string, headless: boolean, signal?: AbortSignal): Promise<CdpClient> {
  const profileDir = path.join(profileRoot, "browser-profile");
  fs.mkdirSync(profileDir, { recursive: true });
  const portFile = path.join(profileDir, "DevToolsActivePort");
  try { fs.rmSync(portFile, { force: true }); } catch {}

  const args = [
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--window-size=1280,900",
  ];
  if (headless) args.push("--headless=new");
  args.push("about:blank");

  log.info("launching browser", { binary, headless, profileDir });
  const proc = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"] });
  child = proc;

  let stderrWs: string | null = null;
  let stderrTail = "";
  proc.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    stderrTail = (stderrTail + text).slice(-1500);
    const m = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) stderrWs = m[1]!;
  });
  proc.on("exit", (code) => {
    if (child === proc) {
      log.info("managed browser exited", { code });
      child = null;
      client?.close();
      client = null;
      resetState();
    }
  });

  const deadline = Date.now() + 15_000;
  let wsUrl: string | null = null;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      shutdownBrowser();
      throw new Error("Browser launch aborted");
    }
    if (proc.exitCode !== null) {
      shutdownBrowser();
      throw new Error(`Browser exited before debugging started (code ${proc.exitCode}): ${stderrTail.trim().slice(0, 300)}`);
    }
    wsUrl = stderrWs ?? readDevToolsFile(profileDir);
    if (wsUrl) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!wsUrl) {
    shutdownBrowser();
    throw new Error("Timed out waiting for browser DevTools endpoint to start");
  }
  return CdpClient.connect(wsUrl);
}

async function ensureClient(settings: AppSettings, signal?: AbortSignal): Promise<CdpClient> {
  const key = `${settings.browserMode}|${settings.browserHeadless}|${settings.browserPath}`;
  if (client?.isOpen() && connectedKey === key) return client;
  if (client || child) shutdownBrowser();

  if (settings.browserMode === "attach") {
    const wsUrl = findActiveDevToolsUrl();
    if (!wsUrl) {
      throw new Error(
        "No running Chrome remote debugging session found. Open chrome://inspect/#remote-debugging in Chrome to enable remote debugging, or switch browserMode to \"managed\" in settings.",
      );
    }
    log.info("attaching to running browser", { wsUrl });
    client = await CdpClient.connect(wsUrl);
  } else {
    const binary = findBrowserBinary(settings.browserPath);
    if (!binary) {
      throw new Error(
        settings.browserPath
          ? `Configured browser executable not found: ${settings.browserPath}`
          : "No Chromium-based browser found (Chrome, Brave, Edge, Arc, or Chromium). Install Chrome or set browserPath in settings.json.",
      );
    }
    client = await launchManaged(binary, settings.browserHeadless, signal);
  }

  connectedKey = key;
  client.on((ev) => {
    if (ev.method === "Target.targetDestroyed" || ev.method === "Target.detachedFromTarget") {
      const tid = ev.params?.targetId;
      if (tid) {
        sessions.delete(tid);
        tabRefs.delete(tid);
        if (activeTargetId === tid) activeTargetId = null;
      }
    }
  });
  return client;
}

export async function listTabs(settings: AppSettings, signal?: AbortSignal): Promise<BrowserTab[]> {
  const c = await ensureClient(settings, signal);
  const { targetInfos = [] } = await c.send<{ targetInfos: any[] }>("Target.getTargets", undefined, { signal });
  const pages = targetInfos.filter((t) => t.type === "page");
  if (activeTargetId && !pages.some((p) => p.targetId === activeTargetId)) activeTargetId = pages[0]?.targetId ?? null;
  if (!activeTargetId && pages[0]) activeTargetId = pages[0].targetId;
  return pages.map((p) => ({ id: p.targetId, title: p.title || "(untitled)", url: p.url || "about:blank", active: p.targetId === activeTargetId }));
}

export async function ensurePage(settings: AppSettings, opts: { tabId?: string; newTab?: boolean; signal?: AbortSignal } = {}): Promise<PageHandle> {
  const c = await ensureClient(settings, opts.signal);
  let targetId = opts.tabId;

  if (opts.newTab) {
    const { targetId: created } = await c.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" }, { signal: opts.signal });
    targetId = created;
  } else {
    const tabs = await listTabs(settings, opts.signal);
    if (targetId && !tabs.some((t) => t.id === targetId)) throw new Error(`Tab ${targetId} not found. Run browser_tabs to list open tabs.`);
    targetId = targetId ?? activeTargetId ?? tabs[0]?.id;
    if (!targetId) {
      const { targetId: created } = await c.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" }, { signal: opts.signal });
      targetId = created;
    }
  }

  activeTargetId = targetId;
  let sessionId = sessions.get(targetId);
  if (!sessionId) {
    const attached = await c.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true }, { signal: opts.signal });
    sessionId = attached.sessionId;
    sessions.set(targetId, sessionId);
    await c.send("Page.enable", undefined, { sessionId, signal: opts.signal }).catch(() => {});
    await c.send("Runtime.enable", undefined, { sessionId, signal: opts.signal }).catch(() => {});
  }
  await c.send("Target.activateTarget", { targetId }, { signal: opts.signal }).catch(() => {});
  return { client: c, targetId, sessionId };
}

export async function closeTab(settings: AppSettings, tabId: string, signal?: AbortSignal): Promise<void> {
  const c = await ensureClient(settings, signal);
  await c.send("Target.closeTarget", { targetId: tabId }, { signal });
  sessions.delete(tabId);
  tabRefs.delete(tabId);
  if (activeTargetId === tabId) activeTargetId = null;
}

export function setTabRefs(targetId: string, refs: Map<string, number>) {
  tabRefs.set(targetId, refs);
}

export function getTabRef(targetId: string, ref: string): number | undefined {
  const normalized = ref.startsWith("@") ? ref : `@${ref}`;
  return tabRefs.get(targetId)?.get(normalized);
}
