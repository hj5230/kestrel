// Settings live in one JSON file beside the database, the way an editor keeps settings.json: only the values that
// differ from the defaults are written, the file can be edited by hand, and edits made while the app runs are picked
// up. This module only reads, writes and watches the file; what the values mean is settings.ts's business.
import fs from "node:fs";
import path from "node:path";
import { logger } from "../log";

const log = logger("settings");

let file = "";
let written = "";
let watcher: fs.FSWatcher | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

export const settingsFilePath = () => file;

/** The file's values, `null` when there is no file yet, or an error when it is not a JSON object. */
export function readSettingsFile(): Record<string, unknown> | null | Error {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e: any) {
    if (e?.code === "ENOENT") return null;
    return e instanceof Error ? e : new Error(String(e));
  }
  written = text;
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return new Error("settings file is not a JSON object");
    return value as Record<string, unknown>;
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

/** Atomic: a crash mid-write leaves the old file. Owner-only, since it can hold API keys. */
export function writeSettingsFile(values: Record<string, unknown>) {
  const text = JSON.stringify(values, null, 2) + "\n";
  if (text === written && fs.existsSync(file)) return;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  written = text;
}

/** Point at the file for this data folder and call `changed` when someone else edits it. Editors often save by
 *  replacing the file, so the folder is watched rather than the file itself. */
export function openSettingsFile(dataDir: string, dev: boolean, changed: () => void) {
  closeSettingsFile();
  fs.mkdirSync(dataDir, { recursive: true });
  file = path.join(dataDir, dev ? "settings-dev.json" : "settings.json");
  written = "";
  try {
    watcher = fs.watch(dataDir, (_event, name) => {
      if (name && name !== path.basename(file)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        let text = "";
        try { text = fs.readFileSync(file, "utf8"); } catch { return; }
        if (text !== written) changed();
      }, 150);
    });
    watcher.unref?.();
  } catch (e) {
    log.warn("settings file cannot be watched", { error: e });
  }
}

export function closeSettingsFile() {
  watcher?.close();
  watcher = null;
  if (timer) clearTimeout(timer);
  timer = null;
}
