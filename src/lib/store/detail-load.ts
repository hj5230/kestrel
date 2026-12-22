// Loading a session's detail. On the phone a transcript opens from its local copy at once and then fetches only what
// is new (or, without a copy, the latest page first and older pages quietly after), so even long sessions on a slow
// link never wait on the whole history. The desktop reads its own sidecar and keeps loading the whole transcript.
import type { DetailQuery, SessionDetail, StoredMessage } from "@shared/protocol"
import { rpc } from "../api"
import { connectionGeneration } from "../connection-generation"
import { logger } from "../log"
import { isMobileApp } from "../platform"
import { details, detailSignal, pairedMac, persistCurrentMacCache, sessions, type DetailState } from "../store"
import { peekCachedDetail, readDetail, writeDetail, type CachedDetail } from "./detail-cache"
import { staleDetails, touchDetailLru } from "./reconcile"

const log = logger("detail")
/** Messages in the first page; enough for the rows shown on open and a good way up. */
export const TAIL = 120
/** Messages per older page fetched in the background. */
const PAGE = 300
const PERSIST_MS = 1500

/** Messages the server knows (an unsent prompt shown while sending has a negative seq). */
export const stored = (msgs: StoredMessage[]) => msgs.filter((m) => m.seq >= 0)

export function cachedToDetailState(cached: CachedDetail): DetailState {
  return {
    session: cached.session,
    messages: cached.messages,
    compactions: cached.compactions,
    hasOlder: cached.hasOlder,
    approvals: [],
    questions: [],
    streaming: null,
    phase: null,
    runningTools: {},
    queued: [],
    suggestions: cached.suggestions ?? cached.session.suggestions ?? [],
    compacting: false,
  }
}

/** Synchronously seeds `detailSignal(id)` from the in-memory cache mirror before route transition renders. */
export function hydrateDetailSync(id: string): DetailState | null {
  const sig = detailSignal(id)
  if (sig.peek()) {
    touchDetailLru(id)
    return sig.peek()
  }
  const cached = peekCachedDetail(pairedMac.peek()?.fingerprint, id)
  if (!cached) return null
  const state = cachedToDetailState(cached)
  sig.value = state
  touchDetailLru(id)
  return state
}

let foregroundLoads = 0
export const hasForegroundDetailWork = () => foregroundLoads > 0
export function beginForegroundWork() {
  foregroundLoads++
  let done = false
  return () => {
    if (!done) {
      done = true
      foregroundLoads = Math.max(0, foregroundLoads - 1)
    }
  }
}

export function detailQuery(cur: DetailState | null | undefined): DetailQuery | undefined {
  if (!isMobileApp) return undefined
  const last = cur ? stored(cur.messages).at(-1) : undefined
  const ts = (last?.message as { timestamp?: number } | undefined)?.timestamp
  return last && typeof ts === "number" ? { tail: TAIL, since: { seq: last.seq, timestamp: ts } } : { tail: TAIL }
}

/** Combines a fetched detail with what is shown. `known` are the seqs shown when the request went out: anything
 *  shown now beyond the fetched messages and not in `known` arrived by event meanwhile, and is kept. */
export function mergeDetail(cur: DetailState | null | undefined, d: SessionDetail, query: DetailQuery | undefined, known: Set<number>): DetailState {
  let messages: StoredMessage[]
  let hasOlder = false
  if (d.window?.delta && cur && query?.since) {
    const upto = query.since.seq
    messages = [...stored(cur.messages).filter((m) => m.seq <= upto), ...d.messages]
    hasOlder = !!cur.hasOlder
  } else {
    messages = d.messages
    hasOlder = !!d.window?.hasOlder
  }
  const prevLastStored = cur ? (stored(cur.messages).at(-1)?.seq ?? -1) : -1
  const lastSeq = messages.at(-1)?.seq ?? -1
  const arrived = cur ? stored(cur.messages).filter((m) => m.seq > lastSeq && !known.has(m.seq)) : []
  const newStoredUsers = messages.filter(
    (m) => m.seq > prevLastStored && m.message.role === "user" && !(m.message as { merge?: unknown }).merge,
  ).length
  const pending = cur ? cur.messages.filter((m) => m.seq < 0).slice(newStoredUsers) : []
  const { window: _w, ...rest } = d
  const session = pending.length > 0 && rest.session.status === "idle" ? { ...rest.session, status: "running" as const } : rest.session
  const phase = pending.length > 0 && !rest.phase ? (cur?.phase ?? "preparing") : rest.phase
  return { ...rest, session, phase, messages: [...messages, ...arrived, ...pending], compacting: !!d.compacting, hasOlder }
}

const inFlight = new Map<string, Promise<{ next: DetailState; eventSeq: number }>>()

export function fetchDetail(id: string): Promise<{ next: DetailState; eventSeq: number }> {
  hydrateDetailSync(id)
  const key = `${connectionGeneration.capture()}:${id}`
  const existing = inFlight.get(key)
  if (existing) return existing
  const run = (async () => {
    const sig = detailSignal(id)
    const fp = pairedMac.peek()?.fingerprint
    if (!sig.peek() && fp) {
      const cached = await readDetail(fp, id)
      if (cached && !sig.peek()) {
        sig.value = cachedToDetailState(cached)
        touchDetailLru(id)
      }
    }
    const cur = sig.peek()
    const known = new Set(cur?.messages.map((m) => m.seq) ?? [])
    const query = detailQuery(cur)
    const d = await rpc<SessionDetail>("sessions.get", { id, ...query })
    return { next: mergeDetail(sig.peek(), d, query, known), eventSeq: d.eventSeq ?? 0 }
  })().finally(() => {
    if (inFlight.get(key) === run) inFlight.delete(key)
  })
  inFlight.set(key, run)
  return run
}

export function commitDetail(id: string, next: DetailState) {
  detailSignal(id).value = next
  touchDetailLru(id)
  persistDetail(id)
  persistCurrentMacCache()
  if (next.hasOlder) void backfill(id)
  return next
}

export async function loadDetail(id: string) {
  const end = beginForegroundWork()
  try {
    const { next } = await fetchDetail(id)
    return commitDetail(id, next)
  } finally {
    end()
  }
}

/** Silent pointerdown/touchstart prefetcher: hydrates synchronously and kicks off delta refresh if needed. */
export function prefetchDetail(id: string) {
  const cur = hydrateDetailSync(id)
  if (!isMobileApp) return
  const info = sessions.peek().find((s) => s.id === id)
  if (cur && info && !staleDetails.has(id) && cur.session.updatedAt >= info.updatedAt && info.status === "idle") return
  void loadDetail(id).catch(() => {})
}

const filling = new Set<string>()

/** Fetches older pages one by one until the transcript is whole, prepending each as it comes. */
async function backfill(id: string) {
  if (filling.has(id)) return
  filling.add(id)
  const gen = connectionGeneration.capture()
  try {
    while (true) {
      while (hasForegroundDetailWork() && connectionGeneration.current(gen)) {
        await new Promise((r) => setTimeout(r, 120))
      }
      const cur = details.get(id)?.peek()
      const first = cur ? stored(cur.messages)[0] : undefined
      if (!cur?.hasOlder || !first || !connectionGeneration.current(gen)) return
      const page = await rpc<SessionDetail>("sessions.get", { id, tail: PAGE, before: first.seq })
      const now = details.get(id)?.peek()
      if (!now || !connectionGeneration.current(gen)) return
      const head = stored(now.messages)[0]?.seq ?? Number.MAX_SAFE_INTEGER
      const older = page.messages.filter((m) => m.seq < head)
      details.get(id)!.value = { ...now, messages: [...older, ...now.messages], hasOlder: !!page.window?.hasOlder && older.length > 0 }
      persistDetail(id)
    }
  } catch (e) {
    log.info("older messages not loaded yet", { sessionId: id, error: e })
  } finally {
    filling.delete(id)
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

/** Saves the shown transcript for instant reopening, at most every PERSIST_MS per session. */
export function persistDetail(id: string) {
  if (!isMobileApp || timers.has(id)) return
  timers.set(id, setTimeout(() => {
    timers.delete(id)
    const fp = pairedMac.peek()?.fingerprint
    const d = details.get(id)?.peek()
    if (!fp || !d) return
    void writeDetail(fp, id, {
      session: d.session,
      messages: stored(d.messages),
      compactions: d.compactions,
      suggestions: d.suggestions ?? [],
      hasOlder: !!d.hasOlder,
      savedAt: Date.now(),
    })
  }, PERSIST_MS))
}
