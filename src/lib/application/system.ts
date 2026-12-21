// Typed system operation contracts at the sidecar boundary.
import type { AppInfo, AppSettings, ComputerStatus, FilePreview, HistoryStatus, UsageSummary, UpdateStatus } from "@shared/protocol"
import { wire, empty } from "./wire"

export const systemQueries = {
  "app.info": empty<AppInfo>("app.info"),
  "settings.get": empty<AppSettings>("settings.get"),
  "history.status": empty<HistoryStatus>("history.status"),
  "media.status": empty<{ path: string | null; configured: boolean; version: string | null }>("media.status"),
  "browser.status": empty<{ path: string | null; configured: boolean }>("browser.status"),
  "computer.status": empty<ComputerStatus>("computer.status"),
  "tools.status": empty<{ shell: string; ripgrep: string | null }>("tools.status"),
  "permissions.defaults": empty<{ bashWhitelist: string[] }>("permissions.defaults"),
  "usage.summary": wire<{ days?: number }, UsageSummary>("usage.summary"),
  "fs.complete": wire<{ cwd: string; query: string; limit?: number }, string[]>("fs.complete"),
  "fs.dirs": wire<{ path: string }, string[]>("fs.dirs"),
  "fs.recentDirs": empty<string[]>("fs.recentDirs"),
  "files.preview": wire<{ path: string }, FilePreview>("files.preview"),
  "update.status": empty<UpdateStatus>("update.status"),
}

export const systemCommands = {
  "settings.update": wire<Partial<AppSettings>, AppSettings>("settings.update"),
  "app.open": wire<{ path: string; reveal?: boolean }, true>("app.open"),
  "history.rebuild": empty<true>("history.rebuild"),
  "computer.grantPermissions": empty<boolean>("computer.grantPermissions"),
  "update.check": empty<UpdateStatus>("update.check"),
}
