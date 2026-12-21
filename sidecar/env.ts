import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const HOME = os.homedir();

export function defaultDataDir(): string {
  if (process.platform === "darwin") return path.join(HOME, "Library", "Application Support", "site.hj5230.kestrel");
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(HOME, "AppData", "Roaming"), "site.hj5230.kestrel");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(HOME, ".local", "share"), "site.hj5230.kestrel");
}

export function expandHome(p: string): string {
  if (!p) return p;
  if (p === "~") return HOME;
  if (p.startsWith("~/") || p.startsWith("~\\")) return path.join(HOME, p.slice(2));
  return p;
}

export function collapseHome(p: string): string {
  const insens = process.platform === "win32" || process.platform === "darwin";
  const match = insens ? p.toLowerCase().startsWith(HOME.toLowerCase()) : p.startsWith(HOME);
  if (!match) return p;
  const rest = p.slice(HOME.length);
  if (!rest || rest.startsWith("/") || rest.startsWith("\\")) return "~" + rest;
  return p;
}

export function isExecutable(p: string): boolean {
  try {
    if (process.platform !== "win32") fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

let shellEnv: Record<string, string> = { ...(process.env as Record<string, string>) };

export function which(bin: string, customPath?: string): string | null {
  if (!bin) return null;
  const dirs = (customPath ?? (shellEnv.PATH || process.env.PATH || "")).split(path.delimiter).filter(Boolean);
  if (process.platform === "win32") {
    const rawExt = shellEnv.PATHEXT || process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM";
    const exts = rawExt.split(";").filter(Boolean).map((e) => e.toLowerCase());
    const suffixes = path.extname(bin) ? ["", ...exts] : exts;
    for (const d of dirs) {
      for (const ext of suffixes) {
        const p = path.join(d, bin + ext);
        if (isExecutable(p)) return p;
      }
    }
    return null;
  }
  for (const d of dirs) {
    const p = path.join(d, bin);
    if (isExecutable(p)) return p;
  }
  return null;
}

function resolveDefaultShell(): string {
  if (process.env.SHELL && (process.platform !== "win32" || isExecutable(process.env.SHELL))) return process.env.SHELL;
  if (process.platform === "darwin") return "/bin/zsh";
  if (process.platform !== "win32") return "/bin/bash";

  const pf = process.env.PROGRAMFILES || "C:\\Program Files";
  const pfx86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
  const local = process.env.LOCALAPPDATA || path.join(HOME, "AppData", "Local");
  const gitBashes = [
    path.join(pf, "Git", "bin", "bash.exe"),
    path.join(pf, "Git", "usr", "bin", "bash.exe"),
    path.join(pfx86, "Git", "bin", "bash.exe"),
    path.join(local, "Programs", "Git", "bin", "bash.exe"),
    path.join(HOME, "scoop", "apps", "git", "current", "bin", "bash.exe"),
  ];
  for (const candidate of gitBashes) if (isExecutable(candidate)) return candidate;
  const bashOnPath = which("bash", process.env.PATH || "");
  if (bashOnPath && !/[\\/]system32[\\/]bash\.exe$/i.test(bashOnPath)) return bashOnPath;
  return which("pwsh", process.env.PATH || "") ?? which("powershell", process.env.PATH || "") ?? process.env.COMSPEC ?? "cmd.exe";
}

export const SHELL = resolveDefaultShell();

export function shellArgs(shell: string, command: string): string[] {
  const base = (shell.split(/[\\/]/).pop() ?? shell).toLowerCase();
  if (base === "pwsh" || base === "pwsh.exe" || base === "powershell" || base === "powershell.exe") {
    return ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command];
  }
  if (base === "cmd" || base === "cmd.exe") return ["/d", "/s", "/c", command];
  return ["-c", command];
}

export function openExternal(target: string, opts?: { reveal?: boolean }) {
  if (process.platform === "darwin") {
    spawnSync("open", opts?.reveal ? ["-R", target] : [target]);
    return;
  }
  if (process.platform === "win32") {
    if (opts?.reveal) {
      spawn("explorer.exe", [`/select,${path.win32.normalize(target)}`], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
    } else if (/^https?:\/\//i.test(target)) {
      spawn("rundll32.exe", ["url.dll,FileProtocolHandler", target], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
    } else {
      spawn("explorer.exe", [path.win32.normalize(target)], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
    }
    return;
  }
  spawn("xdg-open", [opts?.reveal ? path.dirname(target) : target], { detached: true, stdio: "ignore" }).unref();
}

let resolving: Promise<void> | null = null;

export function shellEnvReady(): Promise<void> {
  return resolving ?? Promise.resolve();
}

export function resolveShellEnv(): Promise<void> {
  resolving ??= doResolve();
  return resolving;
}

async function doResolve(): Promise<void> {
  if (process.platform === "win32") {
    const pf = process.env.PROGRAMFILES || "C:\\Program Files";
    const local = process.env.LOCALAPPDATA || path.join(HOME, "AppData", "Local");
    const extras = [
      path.join(HOME, ".cargo", "bin"),
      path.join(HOME, ".bun", "bin"),
      path.join(HOME, ".local", "bin"),
      path.join(local, "Microsoft", "WinGet", "Links"),
      path.join(HOME, "scoop", "shims"),
      path.join(pf, "Git", "cmd"),
      path.join(pf, "Git", "usr", "bin"),
    ].filter((d) => {
      try { return fs.statSync(d).isDirectory(); } catch { return false; }
    });
    const cur = (shellEnv.PATH || process.env.PATH || "").split(path.delimiter).filter(Boolean);
    const seen = new Set(cur.map((d) => d.toLowerCase()));
    for (const d of extras) if (!seen.has(d.toLowerCase())) cur.push(d);
    shellEnv = { ...shellEnv, PATH: cur.join(path.delimiter) };
    return;
  }
  try {
    const marker = "__KESTREL_ENV__";
    const proc = Bun.spawn([SHELL, "-ilc", `printf '${marker}'; env -0; printf '${marker}'`], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      env: { ...process.env, KESTREL_RESOLVING_ENV: "1" },
    });
    const timer = setTimeout(() => proc.kill(), 8000);
    const text = await new Response(proc.stdout).text();
    clearTimeout(timer);
    const start = text.indexOf(marker);
    const end = text.lastIndexOf(marker);
    if (start < 0 || end <= start) return;
    const body = text.slice(start + marker.length, end);
    const env: Record<string, string> = {};
    for (const entry of body.split("\0")) {
      const i = entry.indexOf("=");
      if (i > 0) env[entry.slice(0, i)] = entry.slice(i + 1);
    }
    delete env.KESTREL_RESOLVING_ENV;
    if (env.PATH) shellEnv = { ...shellEnv, ...env };
  } catch {
    // fall back to inherited environment
  }
}

export function getShellEnv(): Record<string, string> {
  return shellEnv;
}
