// The store: unified configuration in settings.json (db/settings.ts), and one SQLite database for sessions and their
// messages, usage and paired devices. Callers use it as one namespace (`import * as store from "./db"`).
import { closeConnection, connect } from "./db/connection";
import { recoverQuestions } from "./db/questions";
import { loadSettings, mergeBashDefaults } from "./db/settings";
import { closeSettingsFile } from "./db/settings-file";

export { db, dbPath, isDbOpen } from "./db/connection";
export { DEFAULT_SETTINGS, getSettings, saveSettings, onSettingsChanged, onConfigChanged, listMcpServers, upsertMcpServer, deleteMcpServer, type ConfigChange } from "./db/settings";
export { listProviders, getProvider, upsertProvider, deleteProvider, listModels, getModel, upsertModel, backfillModels, deleteModel } from "./db/providers";
export { listSessions, listForkTitles, getSession, insertSession, updateSession, addSessionUsage, setContextTokens, deleteSession } from "./db/sessions";
export { loadMessages, loadMessagesAfter, loadMessagesPage, prefixMatches, loadMessage, loadToolResult, appendMessage, truncateMessages, copyMessages, rewriteSessionPathPrefix, listCompactions, addCompaction, searchMessages } from "./db/messages";
export { recordUsage, recordToolEvent, usageSummary } from "./db/usage";
export { recordMemoryEvent, recordImpressions, recordOpens, getMemoryStatsMap, recordGovernanceEvent, listGovernanceEventsSince, memoryMetricsSummary } from "./db/telemetry";
export { listDevices, addDevice, deviceByTokenHash, touchDevice, deleteDevice, deleteAllDevices, type DeviceRow } from "./db/devices";

export function openDb(dataDir: string, dev: boolean) {
  connect(dataDir, dev);
  loadSettings(dataDir, dev);
  mergeBashDefaults();
  recoverQuestions();
}

export function closeDb() {
  closeSettingsFile();
  closeConnection();
}
