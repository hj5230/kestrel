// Platform-specific discovery of installed Chromium-based browsers and active DevToolsActivePort sessions.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expandHome, which } from "../env";

const MAC_BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Arc.app/Contents/MacOS/Arc",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];

function winBrowsers(): string[] {
  const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter((x): x is string => !!x);
  const rels = [
    ["Google", "Chrome", "Application", "chrome.exe"],
    ["Google", "Chrome SxS", "Application", "chrome.exe"],
    ["Microsoft", "Edge", "Application", "msedge.exe"],
    ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
    ["Chromium", "Application", "chrome.exe"],
  ];
  const out: string[] = [];
  for (const r of roots) for (const rel of rels) out.push(path.join(r, ...rel));
  return out;
}

const WIN_LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");

const ACTIVE_PORT_DIRS = process.platform === "win32"
  ? [
      path.join(WIN_LOCAL, "Google", "Chrome", "User Data"),
      path.join(WIN_LOCAL, "Google", "Chrome SxS", "User Data"),
      path.join(WIN_LOCAL, "Microsoft", "Edge", "User Data"),
      path.join(WIN_LOCAL, "BraveSoftware", "Brave-Browser", "User Data"),
      path.join(WIN_LOCAL, "Chromium", "User Data"),
    ]
  : [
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
  const candidates = process.platform === "win32" ? winBrowsers() : MAC_BROWSERS;
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  for (const bin of ["chrome", "msedge", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const found = which(bin);
    if (found) return found;
  }
  return null;
}

export function readDevToolsFile(profileDir: string): string | null {
  const file = path.join(profileDir, "DevToolsActivePort");
  if (!fs.existsSync(file)) return null;
  try {
    const [portStr, wsPath] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
    const port = Number(portStr);
    if (Number.isInteger(port) && port > 0 && wsPath?.startsWith("/")) return `ws://127.0.0.1:${port}${wsPath}`;
  } catch {}
  return null;
}

export function findActiveDevToolsUrl(): string | null {
  for (const dir of ACTIVE_PORT_DIRS) {
    const url = readDevToolsFile(dir);
    if (url) return url;
  }
  return null;
}
