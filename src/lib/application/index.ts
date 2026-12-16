// Public application API. Views dispatch typed operations; only handlers can mutate app-owned state.
import type { AppSettings, RemoteStatus } from "@shared/protocol"
import { downloadText, pickDirectory } from "../download"
import { reprobeRoute } from "../api"
import { reprobing, setConnectionRoute } from "../connection-state"
import { pokeReconnect } from "../events"
import { previewSound, setFeedbackPrefs } from "../feedback"
import { prepareImage } from "../images"
import { logExport, logInfo, logQuery, logReveal } from "../log-view"
import { pairWithMac, scanPairingCode } from "../pairing"
import { activeSubagentId, addingMac, adoptPairedMac, backRoute, boot, createSession, forgetPairedMac, loadDetail, mcpServers, mergeJobs, openSession, paletteOpen, refreshProviders, refreshSessions, remoteStatus, route, switchMac, updateSettings, type Route } from "../store"
import { checkForUpdate, installUpdate } from "../update"
import { catalogCommands, catalogQueries } from "./catalog"
import { conversationCommands, conversationQueries } from "./conversation"
import { extensionsCommands, extensionsQueries } from "./extensions"
import { createRegistry } from "./registry"
import { remoteCommands, remoteQueries } from "./remote"
import { startSession, sendDraft, updateSessionOptimistic } from "./draft"
import { prefetchDetail } from "../store/detail-load"
import { pickFilePaths } from "../attach"
import { openLink } from "../links"
import { loadStoredImage, type StoredImageRef } from "../stored-image"
import { systemCommands, systemQueries } from "./system"
import { appEvents } from "./topics"

// Most remote actions also return a fresh status snapshot, including when the settings page polls.
function withRemoteStatus<Args extends unknown[]>(handler: (...args: Args) => Promise<RemoteStatus>) {
  return async (...args: Args) => (remoteStatus.value = await handler(...args))
}

export const { invoke, Events } = createRegistry({
  ...catalogCommands,
  ...conversationCommands,
  ...extensionsCommands,
  "sessions.update": updateSessionOptimistic,
  "app.open": systemCommands["app.open"],
  "history.rebuild": systemCommands["history.rebuild"],
  "computer.grantPermissions": systemCommands["computer.grantPermissions"],
  "remote.tailscaleInstall": remoteCommands["remote.tailscaleInstall"],
  "app.boot": () => boot(),
  "navigation.go": (next: Route) => {
    if (next.name === "chat") openSession(next.sessionId)
    else route.value = next
  },
  "navigation.openSession": (id: string) => openSession(id),
  "navigation.closeSettings": () => { route.value = backRoute.value },
  "navigation.leaveSession": (id: string) => {
    const current = route.value
    if (current.name === "chat" && current.sessionId === id) route.value = { name: "home" }
  },
  "palette.setOpen": (open: boolean) => { paletteOpen.value = open },
  "palette.toggle": () => { paletteOpen.value = !paletteOpen.value },
  "sidebar.toggle": () => appEvents.publish("sidebar.toggleRequested", undefined),
  "sessions.createAndOpen": (input?: Parameters<typeof createSession>[0]) => createSession(input),
  "sessions.start": startSession,
  "chat.sendDraft": sendDraft,
  "files.pick": () => pickFilePaths(),
  "sessions.loadDetail": (id: string) => loadDetail(id),
  "sessions.prefetch": (id: string) => prefetchDetail(id),
  "sessions.image": (ref: StoredImageRef) => loadStoredImage(ref),
  "sessions.refresh": () => refreshSessions(),
  "sessions.refreshMergeJobs": async () => {
    const jobs = await conversationQueries["sessions.mergeJobs"]()
    mergeJobs.value = jobs
    return jobs
  },
  "ui.setActiveSubagent": (id: string | null) => { activeSubagentId.value = id },
  "connection.reprobe": async () => {
    if (reprobing.value) return
    reprobing.value = true
    try {
      const next = await reprobeRoute()
      if (next) setConnectionRoute(next)
      pokeReconnect(true)
    } finally {
      reprobing.value = false
    }
  },
  "connection.retry": () => { pokeReconnect(true) },
  "catalog.refresh": () => refreshProviders(),
  "settings.update": (patch: Partial<AppSettings>) => updateSettings(patch),
  "mcp.refresh": async () => {
    const result = await extensionsQueries["mcp.list"]()
    mcpServers.value = result.statuses
    return result
  },
  "remote.refresh": withRemoteStatus(remoteQueries["remote.status"]),
  "remote.configure": withRemoteStatus(remoteCommands["remote.configure"]),
  "remote.pairingStart": withRemoteStatus(remoteCommands["remote.pairingStart"]),
  "remote.pairingCancel": withRemoteStatus(remoteCommands["remote.pairingCancel"]),
  "remote.revoke": withRemoteStatus(remoteCommands["remote.revoke"]),
  "remote.tailscaleOpen": withRemoteStatus(remoteCommands["remote.tailscaleOpen"]),
  "remote.tailscaleConnect": async () => {
    const result = await remoteCommands["remote.tailscaleConnect"]()
    remoteStatus.value = result.status
    return result
  },
  "remote.stayAwake": withRemoteStatus(remoteCommands["remote.stayAwake"]),
  "remote.resetCertificate": withRemoteStatus(remoteCommands["remote.resetCertificate"]),
  "pairing.setAddingMac": (adding: boolean) => { addingMac.value = adding },
  "pairing.connect": async ({ link, deviceName }: { link: string; deviceName: string }) => adoptPairedMac(await pairWithMac(link, deviceName)),
  "pairing.scan": () => scanPairingCode(),
  "pairing.switchMac": (id: string) => switchMac(id),
  "pairing.forgetMac": (id: string) => forgetPairedMac(id),
  "update.check": () => checkForUpdate(),
  "update.install": () => installUpdate(),
  "feedback.update": (patch: Parameters<typeof setFeedbackPrefs>[0]) => setFeedbackPrefs(patch),
  "feedback.preview": () => previewSound(),
  "exports.downloadText": ({ filename, content }: { filename: string; content: string }) => downloadText(filename, content),
  "fs.pickDirectory": (path?: string) => pickDirectory(path),
  "media.prepareImage": (file: File) => prepareImage(file),
  "links.open": (href: string) => openLink(href),
  "logs.export": () => logExport(),
  "logs.reveal": () => logReveal(),
}, {
  ...catalogQueries,
  ...conversationQueries,
  ...extensionsQueries,
  ...systemQueries,
  "logs.info": () => logInfo(),
  "logs.query": (input: Parameters<typeof logQuery>[0]) => logQuery(input),
}, (event) => appEvents.publish("operation.lifecycle", event))
