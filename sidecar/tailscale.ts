// Tailscale on the desktop: lets a paired phone reach Kestrel away from the local Wi-Fi.
//
// Kestrel does not bundle Tailscale; it drives the user's installation through its CLI (macOS app
// bundle / Homebrew, or Windows `C:\Program Files\Tailscale\tailscale.exe`). Everything here is
// best effort: a missing or stopped Tailscale is a normal state, not an error.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { TailscaleStatus } from "../shared/protocol";
import { which } from "./env";
import { logger } from "./log";

const log = logger("tailscale");

const isWin = process.platform === "win32";
const WIN_DIR = path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Tailscale");
const WIN_CLI = path.join(WIN_DIR, "tailscale.exe");
const WIN_GUI = path.join(WIN_DIR, "tailscale-ipn.exe");
const MAC_APP_BUNDLE = "/Applications/Tailscale.app";
const MAC_APP_CLI = `${MAC_APP_BUNDLE}/Contents/MacOS/Tailscale`;

export const DOWNLOAD_URL = isWin ? "https://tailscale.com/download/windows" : "https://tailscale.com/download/mac";

function cli(): string | null {
  if (isWin) return which("tailscale") ?? (fs.existsSync(WIN_CLI) ? WIN_CLI : null);
  return which("tailscale") ?? [MAC_APP_CLI, "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"].find((p) => fs.existsSync(p)) ?? null;
}

function isAppInstalled(): boolean {
  return isWin ? fs.existsSync(WIN_GUI) : fs.existsSync(MAC_APP_BUNDLE);
}

let cached: { at: number; status: TailscaleStatus } | null = null;

export function tailscaleStatus(maxAgeMs = 5000): TailscaleStatus {
  if (cached && Date.now() - cached.at < maxAgeMs) return cached.status;
  const status = readStatus();
  cached = { at: Date.now(), status };
  return status;
}

function readStatus(): TailscaleStatus {
  const base: TailscaleStatus = { state: "not_installed", tailnet: null, dnsName: null, ips: [], appInstalled: isAppInstalled() };
  const bin = cli();
  if (!bin) return base;
  const r = spawnSync(bin, ["status", "--json"], { encoding: "utf8", timeout: 3000, windowsHide: true });
  let s: any;
  try {
    s = JSON.parse(r.stdout);
  } catch {
    // Installed, but the daemon / app is not running (or not answering).
    log.debug("tailscale is not answering", { exit: r.status, signal: r.signal });
    return { ...base, state: "not_running" };
  }
  const backend = String(s.BackendState ?? "");
  const state: TailscaleStatus["state"] =
    backend === "Running" ? "running" : backend === "NeedsLogin" || backend === "NeedsMachineAuth" ? "needs_login" : backend === "Stopped" ? "stopped" : "not_running";
  return {
    ...base,
    state,
    tailnet: s.CurrentTailnet?.Name ?? null,
    dnsName: state === "running" ? String(s.Self?.DNSName ?? "").replace(/\.$/, "") || null : null,
    ips: state === "running" ? ((s.Self?.TailscaleIPs ?? s.TailscaleIPs ?? []) as string[]).filter((ip) => !ip.includes(":")) : [],
  };
}

/**
 * Brings Tailscale up. When a login is needed the CLI prints an auth URL and waits for the browser
 * flow to finish; we return the URL as soon as it appears and let the process finish on its own.
 */
export function tailscaleConnect(): Promise<{ authUrl: string | null }> {
  const bin = cli();
  if (!bin) return Promise.reject(new Error("Tailscale is not installed"));
  const args = tailscaleStatus(0).state === "needs_login" ? ["login"] : ["up"];
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    let settled = false;
    const timer = setTimeout(() => done(() => resolve({ authUrl: null })), 15000);
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cached = null;
      fn();
    };
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const url = /https:\/\/login\.tailscale\.com\/\S+/.exec(output)?.[0];
      if (url) done(() => resolve({ authUrl: url }));
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (e) => done(() => reject(e)));
    child.on("exit", (code) => done(() => (code === 0 ? resolve({ authUrl: null }) : reject(new Error(output.trim() || `tailscale ${args[0]} exited with ${code}`)))));
  });
}

export function openTailscaleApp() {
  if (isWin) {
    if (fs.existsSync(WIN_GUI)) {
      spawn(WIN_GUI, [], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
    }
  } else {
    spawnSync("open", ["-a", "Tailscale"]);
  }
  cached = null;
}
