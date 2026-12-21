// Discovers and drives the local Cua Driver (`cua-driver`) over its stdio MCP transport.
// Lazily connects on first tool call, keeps a single transport lease so window snapshot
// element indices and zoom coordinate mappings stay valid across turns, and shuts down cleanly.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { version as VERSION } from "../../package.json";
import type { AppSettings, ComputerStatus } from "../../shared/protocol";
import { expandHome, getShellEnv, HOME, isExecutable, which } from "../env";
import { logger } from "../log";

const log = logger("computer");

const CANDIDATES = process.platform === "win32"
  ? [
      path.join(HOME, ".local", "bin", "cua-driver.exe"),
      path.join(process.env.LOCALAPPDATA || path.join(HOME, "AppData", "Local"), "Programs", "CuaDriver", "cua-driver.exe"),
      path.join(HOME, ".cargo", "bin", "cua-driver.exe"),
    ]
  : [
      path.join(HOME, ".local", "bin", "cua-driver"),
      "/Applications/CuaDriver.app/Contents/MacOS/cua-driver",
      "/opt/homebrew/bin/cua-driver",
      "/usr/local/bin/cua-driver",
    ];

const INSTALL_HINT = process.platform === "win32"
  ? "irm https://cua.ai/driver/install.ps1 | iex"
  : "brew install --cask cuadriver";

export type { ComputerStatus };

export interface CuaToolContent {
  type: "text" | "image";
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface CuaCallResult {
  content: CuaToolContent[];
  structured?: Record<string, unknown>;
}

export function findCuaDriver(configured?: string): string | null {
  const custom = configured?.trim();
  if (custom) {
    const resolved = expandHome(custom);
    return isExecutable(resolved) ? resolved : null;
  }
  const onPath = which("cua-driver");
  if (onPath && isExecutable(onPath)) return onPath;
  for (const candidate of CANDIDATES) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

function parseVersion(bin: string): string | null {
  try {
    const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 3000, env: getShellEnv(), windowsHide: true });
    const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
    const m = text.match(/(\d+\.\d+\.\d+(?:-[^\s]+)?)/);
    return m ? m[1] : text.split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}

function parseBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    if (v === "granted" || v === "true" || v === "ok") return true;
    if (v === "denied" || v === "missing" || v === "false") return false;
  }
  return null;
}

export function computerStatus(configured?: string): ComputerStatus {
  const bin = findCuaDriver(configured);
  const isConfigured = !!configured?.trim();
  if (!bin) {
    return {
      path: null,
      configured: isConfigured,
      version: null,
      daemonRunning: false,
      permissions: "unknown",
      accessibility: null,
      screenRecording: null,
    };
  }
  const version = parseVersion(bin);
  let daemonRunning = false;
  let permissions: ComputerStatus["permissions"] = "unknown";
  let accessibility: boolean | null = null;
  let screenRecording: boolean | null = null;
  let reason: string | undefined;

  try {
    const r = spawnSync(bin, ["permissions", "status", "--json"], { encoding: "utf8", timeout: 4000, env: getShellEnv(), windowsHide: true });
    const raw = (r.stdout ?? "").trim();
    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      daemonRunning = !!parsed.daemon_running;
      accessibility = parseBool(parsed.accessibility);
      screenRecording = parseBool(parsed.screen_recording ?? parsed.screenRecording);
      if (typeof parsed.reason === "string" && parsed.reason.trim()) reason = parsed.reason.trim();
      if (accessibility === true && screenRecording === true) permissions = "granted";
      else if (accessibility === false || screenRecording === false) permissions = "missing";
      else if (parsed.status === "granted" || parsed.status === "ok") permissions = "granted";
      else if (parsed.status === "missing" || parsed.status === "denied") permissions = "missing";
    }
  } catch (e) {
    log.debug("permissions status probe failed", { error: e instanceof Error ? e.message : String(e) });
  }

  return { path: bin, configured: isConfigured, version, daemonRunning, permissions, accessibility, screenRecording, reason };
}

export function grantComputerPermissions(configured?: string): boolean {
  const bin = findCuaDriver(configured);
  if (!bin) {
    throw new Error(`Cua Driver (cua-driver) is not installed. Install with: ${INSTALL_HINT}`);
  }
  log.info("requesting desktop permissions via cua-driver", { bin });
  const child = spawn(bin, ["permissions", "grant"], {
    detached: process.platform !== "win32",
    windowsHide: true,
    stdio: "ignore",
    env: getShellEnv(),
  });
  child.unref();
  return true;
}

let client: Client | null = null;
let connecting: Promise<Client> | null = null;
let connectedBin = "";

async function ensureClient(bin: string): Promise<Client> {
  if (client && connectedBin === bin) return client;
  if (connecting && connectedBin === bin) return connecting;
  if (client) await shutdownComputer();

  connectedBin = bin;
  const start = (async () => {
    log.info("connecting cua-driver mcp", { bin });
    const c = new Client({ name: "kestrel-computer", version: VERSION }, { capabilities: {} });
    const transport = new StdioClientTransport({
      command: bin,
      args: ["mcp"],
      env: getShellEnv(),
      stderr: "ignore",
    });
    await Promise.race([
      c.connect(transport),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Timed out starting cua-driver MCP")), 20_000)),
    ]);
    c.onclose = () => {
      if (client === c) {
        log.info("cua-driver mcp connection closed");
        client = null;
        connectedBin = "";
      }
    };
    client = c;
    return c;
  })();

  connecting = start;
  try {
    return await start;
  } catch (e) {
    if (connectedBin === bin) connectedBin = "";
    throw e;
  } finally {
    if (connecting === start) connecting = null;
  }
}

export async function shutdownComputer(): Promise<void> {
  const c = client;
  client = null;
  connecting = null;
  connectedBin = "";
  if (c) await c.close().catch(() => {});
}

export type CuaCaller = (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<CuaCallResult>;

let overrideCaller: CuaCaller | null = null;

/** Test hook to mock cua-driver tool calls without touching the host OS. */
export function setCuaCallerForTests(caller: CuaCaller | null) {
  overrideCaller = caller;
}

const MAX_TEXT_CHARS = 24_000;

export async function callCuaTool(
  settings: Pick<AppSettings, "computerDriverPath">,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<CuaCallResult> {
  if (overrideCaller) return overrideCaller(name, args, signal);
  const bin = findCuaDriver(settings.computerDriverPath);
  if (!bin) {
    throw new Error(
      `Cua Driver (cua-driver) was not found. Install it with \`${INSTALL_HINT}\` or configure its path in Settings → Plugins.`,
    );
  }
  const c = await ensureClient(bin);
  const res: any = await c.callTool({ name, arguments: args }, undefined, {
    signal,
    timeout: 60_000,
    resetTimeoutOnProgress: true,
  });
  const content: CuaToolContent[] = [];
  for (const item of res.content ?? []) {
    if (item.type === "text" && typeof item.text === "string") {
      const t = item.text.length > MAX_TEXT_CHARS ? item.text.slice(0, MAX_TEXT_CHARS) + "\n\n[Truncated]" : item.text;
      content.push({ type: "text", text: t });
    } else if (item.type === "image" && typeof item.data === "string") {
      content.push({ type: "image", data: item.data, mimeType: item.mimeType || "image/png" });
    }
  }
  const structured =
    res.structuredContent && typeof res.structuredContent === "object" && !Array.isArray(res.structuredContent)
      ? (res.structuredContent as Record<string, unknown>)
      : undefined;
  if (!content.length && structured) {
    const json = JSON.stringify(structured, null, 2);
    content.push({ type: "text", text: json.length > MAX_TEXT_CHARS ? json.slice(0, MAX_TEXT_CHARS) + "\n\n[Truncated]" : json });
  }
  if (!content.length) content.push({ type: "text", text: "(empty result)" });
  if (res.isError) {
    const msg = content
      .filter((x) => x.type === "text")
      .map((x) => x.text)
      .join("\n")
      .trim();
    throw new Error(msg || `cua-driver tool ${name} failed`);
  }
  return { content, structured };
}
