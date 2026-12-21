// The app itself: info, settings, history indexing, media conversion, usage and the default allowlist.
import type { AppSettings } from "../../shared/protocol";
import * as store from "../db";
import { emit } from "../hub";
import { memoryConfigured } from "../memory-config";
import { cancelMemoryWork, memoryConfigKey, prepareMemory } from "../memory-retrieval";
import { DEFAULT_BASH_WHITELIST } from "../permissions";
import { historyStatus, rebuildHistory, setHistorySources, syncHistory } from "../history";
import { convertImage, mediaStatus } from "../media";
import { expandHome, openExternal, SHELL, which } from "../env";
import type { Handler } from "./types";
import { appInfo } from "../app-info";
import { logger, setVerbosity } from "../log";
import { syncMcpServers } from "../mcp";
import { reassignSessionsToDefault } from "../sessions";
import { findBrowserBinary, shutdownBrowser } from "../browser/manager";
import { computerStatus, grantComputerPermissions, shutdownComputer } from "../computer/driver";

const log = logger("settings");

/** Settings that name a program the Mac runs. Only the Mac itself may change them: a paired phone that could would
 *  be able to run anything without the approval gate. The settings file sits in the data folder, which the
 *  permission gate always sends to a person, so the agent cannot change it either. */
const EXECUTABLE_SETTINGS = new Set<keyof AppSettings>(["ffmpegPath", "browserPath", "computerDriverPath"]);

/** What a change means for the running app, whether it came from the window or from an edit of the settings file. */
function applySettings(prev: AppSettings, next: AppSettings, keys: string[]) {
  if (keys.includes("logLevel")) setVerbosity(next.logLevel);
  if (keys.some((k) => k === "browserBeta" || k === "browserMode" || k === "browserHeadless" || k === "browserPath")) {
    shutdownBrowser();
  }
  if (keys.some((k) => k === "computerBeta" || k === "computerDriverPath")) {
    void shutdownComputer();
  }
  if (memoryConfigKey(prev) !== memoryConfigKey(next)) cancelMemoryWork();
  if (keys.some((k) => k.startsWith("memory")) && next.memoryEnabled && memoryConfigured(next)) {
    void prepareMemory(next).catch((e) => log.warn("memory could not be prepared", e));
  }
  if (keys.includes("historySources")) {
    setHistorySources(next.historySources);
    syncHistory().catch((e) => log.warn("history sync failed", e));
  }
}

const changedKeys = (a: AppSettings, b: AppSettings) =>
  (Object.keys(b) as (keyof AppSettings)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

/** Edits to the settings file reach every window, and take effect, as if they had been made in the app. */
export function watchSettingsFile() {
  return store.onConfigChanged(({ prev, next, providersChanged, mcpChanged }) => {
    const keys = changedKeys(prev, next);
    if (keys.length) {
      applySettings(prev, next, keys);
      emit({ type: "settings_changed" });
    }
    if (providersChanged) {
      reassignSessionsToDefault();
      emit({ type: "models_updated" });
    }
    if (mcpChanged) void syncMcpServers().catch((e) => log.warn("MCP reload failed", { error: e }));
  });
}

export const appHandlers: Record<string, Handler> = {
  "app.info": () => ({ ...appInfo(), ripgrep: !!which("rg") }),
  "app.open": ({ path: p, reveal }: { path: string; reveal?: boolean }) => {
    openExternal(expandHome(p), { reveal });
    return true;
  },
  "settings.get": () => store.getSettings(),
  "settings.update": (patch: Partial<AppSettings>, caller) => {
    const blocked = Object.keys(patch).filter((k) => EXECUTABLE_SETTINGS.has(k as keyof AppSettings));
    if (caller.remote && blocked.length) {
      log.warn("remote change to a program path rejected", { keys: blocked, deviceId: caller.deviceId });
      throw new Error("Program paths can only be changed on the desktop");
    }
    const prev = store.getSettings();
    const next = store.saveSettings(patch);
    // Names only: values can be keys or long prompts.
    log.info("settings changed", { keys: Object.keys(patch) });
    applySettings(prev, next, Object.keys(patch));
    // Other windows (and the phone) learn of the change; the caller already has the result.
    emit({ type: "settings_changed" });
    return next;
  },
  /** Read-only: the programs the tools use are whatever this Mac has; they are not configurable. */
  "tools.status": () => ({ shell: SHELL, ripgrep: which("rg") }),
  "history.status": () => historyStatus(),
  "history.rebuild": () => {
    rebuildHistory().catch((e) => log.warn("history rebuild failed", e));
    return true;
  },
  "media.status": () => mediaStatus(),
  "browser.status": () => {
    const configured = store.getSettings().browserPath.trim();
    return { path: findBrowserBinary(configured), configured: !!configured };
  },
  "computer.status": () => computerStatus(store.getSettings().computerDriverPath),
  "computer.grantPermissions": (_params, caller) => {
    if (caller.remote) throw new Error("Desktop permissions can only be granted locally");
    return grantComputerPermissions(store.getSettings().computerDriverPath);
  },
  "media.image": ({ data, name }: { data: string; name?: string }) => convertImage(data, name),
  "permissions.defaults": () => ({ bashWhitelist: DEFAULT_BASH_WHITELIST }),
  "usage.summary": ({ days }) => store.usageSummary(days ?? 30),
};
