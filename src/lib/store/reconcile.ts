// Deterministic two-phase reconciler for reconnects:
// 1. On `sync(resumed)`: missed events already replayed over WS — zero HTTP reload storm.
// 2. On `sync(resync_required)` (or legacy sidecar): buffer incoming WS events, fetch Priority 1
//    snapshots (sessions.list + active chat + open subagent) with automatic retries, reconcile
//    compacting/pacing/unseen/deleted sessions, then replay ONLY buffered events with `_seq > snapshotSeq`.
import type { AppInfo, MergeJob, SequencedServerEvent, SessionDetail, SessionInfo } from "@shared/protocol"
import { toast } from "sonner"
import { clearRevealsForStored } from "../../hooks/use-text-reveal"
import { rpc } from "../api"
import { connectionGeneration } from "../connection-generation"
import { bumpResyncEpoch } from "../connection-state"
import { t } from "../i18n"
import { logger } from "../log"
import { clearPacesForStored, snapPaceTo } from "../pacing"
import { loadUpdateStatus } from "../update"
import {
  activeSubagentId,
  appInfo,
  backRoute,
  details,
  detailSignal,
  loadDetail,
  memoryRev,
  mergeJobs,
  persistCurrentMacCache,
  refreshProviders,
  reloadSettings,
  route,
  sessions,
  setUnseen,
  unseen,
} from "../store"

const log = logger("reconcile")
const MAX_CACHED_DETAILS = 8
const RETRY_DELAYS_MS = [1000, 2000, 4000]

export const staleDetails = new Set<string>()
const detailLru: string[] = []

let reconciling = false
let buffered: SequencedServerEvent[] = []
let reconcileGen = 0

export function touchDetailLru(id: string) {
  staleDetails.delete(id)
  const idx = detailLru.indexOf(id)
  if (idx !== -1) detailLru.splice(idx, 1)
  detailLru.push(id)
  const active = activeChatId()
  const sub = activeSubagentId.value
  while (detailLru.length > MAX_CACHED_DETAILS) {
    const victim = detailLru.find((x) => x !== active && x !== sub)
    if (!victim) break
    detailLru.splice(detailLru.indexOf(victim), 1)
    details.delete(victim)
    staleDetails.delete(victim)
  }
}

export function resetReconciler() {
  reconcileGen++
  reconciling = false
  buffered = []
  staleDetails.clear()
  detailLru.length = 0
}

function activeChatId(): string | null {
  const r = route.value.name === "settings" ? backRoute.value : route.value
  return r.name === "chat" ? r.sessionId : null
}

/** Cleans up stale typewriter/fade-in state for messages that finished while offline. */
export function reconcilePacesAfterSnapshot(d: SessionDetail) {
  const storedTs = new Set<number>()
  for (const s of d.messages) {
    const ts = (s.message as any)?.timestamp
    if (typeof ts === "number") storedTs.add(ts)
  }
  if (storedTs.size) {
    clearPacesForStored(storedTs)
    clearRevealsForStored(storedTs)
  }
  if (d.streaming) {
    const ts = d.streaming.timestamp
    d.streaming.content.forEach((c, i) => {
      if (c.type === "text" && c.text.length > 0) snapPaceTo(`${ts}:${i}`, c.text.length)
    })
  }
}

export function enqueueOrApply(e: SequencedServerEvent, apply: (ev: SequencedServerEvent) => void) {
  if (reconciling) {
    buffered.push(e)
    return
  }
  apply(e)
}

export function deriveMissedUnseen(prev: SessionInfo[], next: SessionInfo[], activeId: string | null): string[] {
  const prevMap = new Map(prev.map((s) => [s.id, s]))
  const newlyFinished: string[] = []
  for (const s of next) {
    if (s.id === activeId || s.kind !== "main" || s.archived) continue
    const before = prevMap.get(s.id)
    if (!before) continue
    const wasRunning = before.status === "running" || before.status === "waiting"
    const nowDone = s.status === "idle" || s.status === "error"
    if (wasRunning && nowDone) newlyFinished.push(s.id)
  }
  return newlyFinished
}

export function replayAfterSnapshot(
  events: SequencedServerEvent[],
  snapshotSeq: number,
  apply: (ev: SequencedServerEvent) => void,
) {
  for (const ev of events) {
    if (typeof ev._seq === "number" && snapshotSeq > 0 && ev._seq <= snapshotSeq) continue
    apply(ev)
  }
}

export function onSyncEvent(
  sync: Extract<SequencedServerEvent, { type: "sync" }>,
  apply: (ev: SequencedServerEvent) => void,
) {
  if (sync.mode === "resumed") {
    log.info("stream resumed cleanly", { seq: sync.seq, replayed: sync.replayed ?? 0 })
    const activeId = activeChatId()
    if (activeId && (!details.get(activeId)?.value || staleDetails.has(activeId))) void loadDetail(activeId).catch(() => {})
    const subId = activeSubagentId.value
    if (subId && (!details.get(subId)?.value || staleDetails.has(subId))) void loadDetail(subId).catch(() => {})
    return
  }
  void fullReconcile(apply)
}

async function fetchPriority1(activeId: string | null, subId: string | null) {
  const [list, activeRes, subRes] = await Promise.all([
    rpc<SessionInfo[]>("sessions.list", {}),
    activeId
      ? rpc<SessionDetail>("sessions.get", { id: activeId }).then(
          (d) => ({ ok: true as const, detail: d }),
          (e: any) => ({ ok: false as const, error: e?.message ?? String(e) }),
        )
      : Promise.resolve(null),
    subId && subId !== activeId
      ? rpc<SessionDetail>("sessions.get", { id: subId }).catch(() => null)
      : Promise.resolve(null),
  ])
  if (activeRes && !activeRes.ok && !/session not found|not found/i.test(activeRes.error)) {
    throw new Error(activeRes.error)
  }
  return { list, activeRes, subRes }
}

export async function fullReconcile(apply: (ev: SequencedServerEvent) => void) {
  const connGen = connectionGeneration.capture()
  const myGen = ++reconcileGen
  reconciling = true
  buffered = []
  const prevSessions = sessions.value
  const activeId = activeChatId()
  const subId = activeSubagentId.value

  let result: Awaited<ReturnType<typeof fetchPriority1>> | null = null
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (!connectionGeneration.current(connGen) || myGen !== reconcileGen) return
    try {
      result = await fetchPriority1(activeId, subId)
      break
    } catch (e) {
      log.warn("reconcile priority-1 failed", { attempt, error: e })
      if (attempt >= RETRY_DELAYS_MS.length) {
        reconciling = false
        const toDrain = buffered
        buffered = []
        for (const ev of toDrain) apply(ev)
        return
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]))
    }
  }

  if (!result || !connectionGeneration.current(connGen) || myGen !== reconcileGen) return

  const { list, activeRes, subRes } = result
  const missed = deriveMissedUnseen(prevSessions, list, activeId)
  if (missed.length) {
    const nextUnseen = new Set(unseen.value)
    for (const id of missed) nextUnseen.add(id)
    setUnseen(nextUnseen)
  }
  sessions.value = list

  let snapshotSeq = 0
  if (activeId && activeRes) {
    if (activeRes.ok) {
      const d = activeRes.detail
      snapshotSeq = Math.max(snapshotSeq, d.eventSeq ?? 0)
      detailSignal(activeId).value = { ...d, compacting: Boolean(d.compacting) }
      touchDetailLru(activeId)
      reconcilePacesAfterSnapshot(d)
    } else {
      details.delete(activeId)
      staleDetails.delete(activeId)
      if (route.value.name === "chat" && route.value.sessionId === activeId) {
        route.value = { name: "home" }
        toast.info(t("chat.sessionRemoved"))
      }
    }
  }
  if (subId && subRes) {
    snapshotSeq = Math.max(snapshotSeq, subRes.eventSeq ?? 0)
    detailSignal(subId).value = { ...subRes, compacting: Boolean(subRes.compacting) }
    touchDetailLru(subId)
    reconcilePacesAfterSnapshot(subRes)
  }

  for (const id of details.keys()) {
    if (id !== activeId && id !== subId) staleDetails.add(id)
  }

  // Release buffering barrier and replay ONLY events strictly newer than the snapshot watermark.
  reconciling = false
  const toDrain = buffered
  buffered = []
  replayAfterSnapshot(toDrain, snapshotSeq, apply)
  bumpResyncEpoch()
  persistCurrentMacCache()

  // Priority 2: non-blocking global state refresh.
  void Promise.allSettled([
    rpc<AppInfo>("app.info").then((info) => { appInfo.value = info }),
    reloadSettings(),
    refreshProviders(),
    loadUpdateStatus(),
    rpc<MergeJob[]>("sessions.mergeJobs").then((jobs) => { mergeJobs.value = jobs }),
  ]).then(() => {
    if (route.value.name === "settings" && route.value.tab === "memory") memoryRev.value++
    persistCurrentMacCache()
  })
}
