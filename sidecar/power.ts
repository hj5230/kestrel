// Keeping the desktop reachable for a paired phone.
//
// On macOS, `pmset disablesleep` turns system sleep off (changed via the standard administrator prompt).
// On Windows, `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` keeps the system awake while
// Kestrel is running without requiring UAC administrator elevation.
import { execFile, spawnSync } from "node:child_process";

let cached: { at: number; value: boolean } | null = null;
let winStayAwake = false;
let winSetState: ((flags: number) => number) | null | undefined;

const ES_CONTINUOUS = 0x8000_0000;
const ES_SYSTEM_REQUIRED = 0x0000_0001;

async function getWinExecutionStateSetter(): Promise<((flags: number) => number) | null> {
  if (winSetState !== undefined) return winSetState;
  try {
    const { dlopen, FFIType } = await import("bun:ffi");
    const lib = dlopen("kernel32.dll", {
      SetThreadExecutionState: { args: [FFIType.u32], returns: FFIType.u32 },
    });
    winSetState = (flags: number) => Number(lib.symbols.SetThreadExecutionState(flags >>> 0));
  } catch {
    winSetState = null;
  }
  return winSetState;
}

export function sleepDisabled(maxAgeMs = 5000): boolean {
  if (process.platform === "win32") return winStayAwake;
  if (process.platform !== "darwin") return false;
  if (cached && Date.now() - cached.at < maxAgeMs) return cached.value;
  const out = spawnSync("/usr/bin/pmset", ["-g"], { encoding: "utf8", timeout: 3000 }).stdout ?? "";
  const value = /^\s*SleepDisabled\s+1\s*$/m.test(out);
  cached = { at: Date.now(), value };
  return value;
}

export async function setSleepDisabled(on: boolean): Promise<void> {
  if (process.platform === "win32") {
    const fn = await getWinExecutionStateSetter();
    if (!fn) throw new Error("Could not update Windows power execution state");
    const prev = fn(on ? (ES_CONTINUOUS | ES_SYSTEM_REQUIRED) >>> 0 : ES_CONTINUOUS >>> 0);
    if (!prev) throw new Error("SetThreadExecutionState failed");
    winStayAwake = on;
    return;
  }
  if (process.platform !== "darwin") throw new Error("Keep-awake is only supported on macOS and Windows");
  const script = `do shell script "/usr/bin/pmset -a disablesleep ${on ? 1 : 0}" with administrator privileges`;
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/osascript", ["-e", script], (err, _stdout, stderr) => {
      cached = null;
      if (!err) return resolve();
      // -128: the user dismissed the password prompt.
      reject(new Error(/-128/.test(stderr) ? "cancelled" : stderr.trim() || err.message));
    });
  });
}
