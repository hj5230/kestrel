// Quietly warms recent historical sessions into IndexedDB + the in-memory LRU mirror on mobile
// whenever the connection is idle, so tapping ANY historical session opens in 0ms with zero spinner.
import type { SessionDetail } from "@shared/protocol"
import { rpc } from "../api"
import { connectionGeneration } from "../connection-generation"
import { isMobileApp } from "../platform"
import { connected, details, pairedMac, sessions } from "../store"
import { readDetail, writeDetail } from "./detail-cache"
import { cachedToDetailState, detailQuery, hasForegroundDetailWork, mergeDetail, stored, TAIL } from "./detail-load"

const WARM_LIMIT = 40
const PAUSE_MS = 90

let warming = false
let queued = false

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function warmRecentDetails() {
  if (!isMobileApp) return
  if (warming) {
    queued = true
    return
  }
  warming = true
  try {
    do {
      queued = false
      await runWarmPass()
    } while (queued)
  } finally {
    warming = false
  }
}

async function runWarmPass() {
  const gen = connectionGeneration.capture()
  const fp = pairedMac.peek()?.fingerprint
  if (!fp) return
  const list = sessions.peek().slice(0, WARM_LIMIT)
  for (const s of list) {
    if (!connectionGeneration.current(gen) || pairedMac.peek()?.fingerprint !== fp) return
    while (hasForegroundDetailWork()) {
      await sleep(150)
      if (!connectionGeneration.current(gen)) return
    }
    // Reading IndexedDB populates the synchronous in-memory LRU mirror even when no RPC is needed.
    const cached = await readDetail(fp, s.id)
    if (!connectionGeneration.current(gen) || pairedMac.peek()?.fingerprint !== fp) return
    const live = details.get(s.id)?.peek()
    if (live && live.session.updatedAt >= s.updatedAt) continue
    if (cached && cached.session.updatedAt >= s.updatedAt) continue
    if (!connected.peek()) return
    try {
      const base = live ?? (cached ? cachedToDetailState(cached) : null)
      const known = new Set(base?.messages.map((m) => m.seq) ?? [])
      const query = detailQuery(base) ?? { tail: TAIL }
      const d = await rpc<SessionDetail>("sessions.get", { id: s.id, ...query })
      if (!connectionGeneration.current(gen) || pairedMac.peek()?.fingerprint !== fp) return
      const merged = mergeDetail(details.get(s.id)?.peek() ?? base, d, query, known)
      await writeDetail(fp, s.id, {
        session: merged.session,
        messages: stored(merged.messages),
        compactions: merged.compactions,
        hasOlder: !!merged.hasOlder,
        savedAt: Date.now(),
      })
    } catch {
      if (!connected.peek()) return
    }
    await sleep(PAUSE_MS)
  }
}
