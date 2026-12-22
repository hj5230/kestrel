// Server events applied to the app's state: sessions, transcripts, runs, requests, and the cues and
// notifications that go with a finished, waiting or failed run.
import type { SequencedServerEvent, StoredMessage } from "@shared/protocol"
import { toast } from "sonner"
import { appEvents } from "../application/topics"
import { markConnected, markDisconnected } from "../connection-state"
import { t } from "../i18n"
import { onPairedMacChanged } from "../pairing"
import { isMobileApp, isTauri } from "../platform"
import { feedback } from "../feedback"
import { updateStatus } from "../update"
import {
  route,
  sessions,
  settings,
  mcpServers,
  mergeJobs,
  isViewingChat,
  memoryRev,
  routinesRev,
  connected,
  remoteStatus,
  pairedMac,
  pairedMacs,
  deviceRevoked,
  unseen,
  setUnseen,
  markSeen,
  details,
  loadDetail,
  patchDetail,
  refreshProviders,
  reloadSettings,
  upsertSession,
} from "../store"
import { enqueueOrApply, fullReconcile, onSyncEvent } from "./reconcile"
import { persistDetail } from "./detail-load"
import { dropDetail } from "./detail-cache"

export async function notify(title: string, body: string) {
  if (!isTauri || document.hasFocus()) return
  try {
    const n = await import("@tauri-apps/plugin-notification")
    let granted = await n.isPermissionGranted()
    if (!granted) granted = (await n.requestPermission()) === "granted"
    if (granted) n.sendNotification({ title, body })
  } catch {}
}

export let eventsWired = false
let legacyFallbackTimer: ReturnType<typeof setTimeout> | null = null
let lastSyncAt = 0

export function appendStoredMessage(messages: StoredMessage[], incoming: StoredMessage): StoredMessage[] {
  if (messages.some((m) => m.seq === incoming.seq)) return messages
  if (incoming.message.role === "user" && !incoming.message.merge) {
    const pendingIdx = messages.findIndex((m) => m.seq < 0)
    if (pendingIdx !== -1) {
      return [...messages.slice(0, pendingIdx), ...messages.slice(pendingIdx + 1), incoming]
    }
  }
  return [...messages, incoming]
}

export function applyServerEvent(e: SequencedServerEvent) {
  switch (e.type) {
    case "sync":
      break
    case "session_updated":
      upsertSession(e.session)
      patchDetail(e.session.id, (d) => ({ ...d, session: e.session }))
      break
    case "session_deleted":
      markSeen(e.id)
      sessions.value = sessions.value.filter((s) => s.id !== e.id)
      details.delete(e.id)
      void dropDetail(pairedMac.peek()?.fingerprint ?? "", e.id)
      if (route.value.name === "chat" && route.value.sessionId === e.id) route.value = { name: "home" }
      break
    case "message_appended":
      patchDetail(e.sessionId, (d) => {
        const next = appendStoredMessage(d.messages, e.stored)
        return next === d.messages ? d : { ...d, messages: next }
      })
      persistDetail(e.sessionId)
      break
    case "messages_reset":
      if (details.get(e.sessionId)?.value) loadDetail(e.sessionId).catch(() => {})
      break
    case "stream":
      patchDetail(e.sessionId, (d) => ({ ...d, streaming: e.message }))
      break
    case "tool_start":
      patchDetail(e.sessionId, (d) => ({
        ...d,
        runningTools: { ...d.runningTools, [e.toolCallId]: { toolName: e.toolName, args: e.args, partial: null, startedAt: Date.now() } },
      }))
      break
    case "tool_update":
      patchDetail(e.sessionId, (d) => {
        const cur = d.runningTools[e.toolCallId]
        if (!cur) return d
        return { ...d, runningTools: { ...d.runningTools, [e.toolCallId]: { ...cur, partial: e.partial } } }
      })
      break
    case "tool_end":
      patchDetail(e.sessionId, (d) => {
        const next = { ...d.runningTools }
        delete next[e.toolCallId]
        return { ...d, runningTools: next }
      })
      break
    case "queue":
      patchDetail(e.sessionId, (d) => {
        let messages = d.messages
        if (e.queued.length > d.queued.length && messages.some((m) => m.seq < 0)) {
          const queuedTexts = new Set(e.queued.map((q) => q.text))
          messages = messages.filter((m) => {
            if (m.seq >= 0 || m.message.role !== "user") return true
            const txt = typeof m.message.content === "string"
              ? m.message.content
              : m.message.content.find((b) => b.type === "text")?.text ?? ""
            return !queuedTexts.has(txt)
          })
        }
        return { ...d, messages, queued: e.queued }
      })
      break
    case "approval_request":
      patchDetail(e.request.sessionId, (d) => ({ ...d, approvals: [...d.approvals.filter((a) => a.id !== e.request.id), e.request] }))
      feedback("input")
      notify(t("notify.approval"), e.request.kind === "bash" ? e.request.detail.slice(0, 120) : e.request.path ?? e.request.toolName)
      break
    case "approval_resolved":
      patchDetail(e.sessionId, (d) => ({ ...d, approvals: d.approvals.filter((a) => a.id !== e.id) }))
      break
    case "question_request":
      patchDetail(e.request.sessionId, (d) => ({ ...d, questions: [...d.questions.filter((q) => q.id !== e.request.id), e.request] }))
      feedback("input")
      notify(t("notify.question"), e.request.questions[0]?.prompt.slice(0, 120) ?? "")
      break
    case "question_resolved":
      patchDetail(e.sessionId, (d) => ({ ...d, questions: d.questions.filter((q) => q.id !== e.id) }))
      break
    case "compaction":
      patchDetail(e.sessionId, (d) => ({ ...d, compactions: [...d.compactions, e.compaction] }))
      break
    case "compacting":
      patchDetail(e.sessionId, (d) => ({ ...d, compacting: e.active }))
      break
    case "phase":
      patchDetail(e.sessionId, (d) => ({ ...d, phase: e.phase }))
      break
    case "suggestions_updated":
      sessions.value = sessions.value.map((s) => (s.id === e.sessionId ? { ...s, suggestions: e.suggestions } : s))
      patchDetail(e.sessionId, (d) => ({
        ...d,
        session: { ...d.session, suggestions: e.suggestions },
        suggestions: e.suggestions,
      }))
      persistDetail(e.sessionId)
      break
    case "mcp_status":
      mcpServers.value = e.servers
      break
    case "merge_jobs_updated":
      mergeJobs.value = e.jobs
      break
    case "memory_changed":
      memoryRev.value++
      break
    case "routines_updated":
      routinesRev.value++
      break
    case "routine_notified":
      routinesRev.value++
      feedback(e.ok ? "done" : "error")
      if (settings.value?.notifyOnFinish) notify(e.title, e.summary || (e.ok ? t("notify.done") : t("notify.failed")))
      break
    case "models_updated":
      void refreshProviders().catch(() => {})
      break
    case "settings_changed":
      void reloadSettings().catch(() => {})
      break
    case "notice":
      if (e.level === "error") toast.error(e.text)
      else if (e.level === "warn") toast.warning(e.text)
      else toast.info(e.text)
      break
    case "run_finished":
      persistDetail(e.sessionId)
      if (isViewingChat(e.sessionId)) {
        markSeen(e.sessionId)
      } else {
        setUnseen(new Set(unseen.value).add(e.sessionId))
      }
      feedback(e.ok ? "done" : "error")
      if (settings.value?.notifyOnFinish) notify(e.ok ? t("notify.done") : t("notify.failed"), e.title)
      break
    case "remote_status":
      remoteStatus.value = e.status
      break
    case "update_status":
      updateStatus.value = e.status
      break
  }
}

export function handleEvents() {
  if (eventsWired) return
  eventsWired = true
  appEvents.subscribe("backend.revoked", () => {
    deviceRevoked.value = true
  })
  if (isMobileApp) {
    void onPairedMacChanged((mac) => {
      if (pairedMac.value?.deviceId === mac.deviceId) pairedMac.value = mac
      pairedMacs.value = pairedMacs.value.map((m) => (m.deviceId === mac.deviceId ? mac : m))
    })
  }
  appEvents.subscribe("backend.connected", (c) => {
    const was = connected.value
    connected.value = c
    if (legacyFallbackTimer) {
      clearTimeout(legacyFallbackTimer)
      legacyFallbackTimer = null
    }
    if (c) {
      markConnected()
      if (!was && Date.now() - lastSyncAt > 2000) {
        // Updated sidecars send `sync` immediately; if talking to an older sidecar or desktop IPC,
        // fall back cleanly to fullReconcile after 200ms.
        legacyFallbackTimer = setTimeout(() => {
          legacyFallbackTimer = null
          void fullReconcile(applyServerEvent)
        }, 200)
      }
    } else {
      lastSyncAt = 0
      markDisconnected()
    }
  })
  appEvents.subscribe("backend.event", (e) => {
    if (e.type === "sync") {
      lastSyncAt = Date.now()
      if (legacyFallbackTimer) {
        clearTimeout(legacyFallbackTimer)
        legacyFallbackTimer = null
      }
      onSyncEvent(e, applyServerEvent)
      return
    }
    enqueueOrApply(e, applyServerEvent)
  })
}
