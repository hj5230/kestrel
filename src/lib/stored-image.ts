// Pictures a paired Mac left out of a transcript (large screenshots, attached photos), fetched one by one when shown
// and kept on the phone so they come back instantly.
import { rpc } from "./api"
import { pairedMac } from "./store"
import { readImage, writeImage, type CachedImage } from "./store/detail-cache"

export interface StoredImageRef {
  sessionId: string
  /** The message holding the picture, or for a tool's result its call id. */
  seq?: number
  toolCallId?: string
  index: number
}

const MEMORY = 40
const memory = new Map<string, Promise<CachedImage | null>>()

export function loadStoredImage(ref: StoredImageRef): Promise<CachedImage | null> {
  const fp = pairedMac.peek()?.fingerprint ?? "local"
  const key = `${fp}:${ref.sessionId}:${ref.seq ?? `t:${ref.toolCallId}`}:${ref.index}`
  let p = memory.get(key)
  if (p) {
    memory.delete(key)
    memory.set(key, p)
    return p
  }
  p = (async () => {
    const cached = await readImage(key)
    if (cached) return cached
    const img = await rpc<CachedImage | null>("sessions.image", { id: ref.sessionId, seq: ref.seq, toolCallId: ref.toolCallId, index: ref.index })
    if (img?.data) void writeImage(key, img)
    return img
  })()
  // A failed fetch is not remembered: the next time the picture is shown it is tried again.
  p.catch(() => memory.delete(key))
  memory.set(key, p)
  while (memory.size > MEMORY) memory.delete(memory.keys().next().value!)
  return p
}
