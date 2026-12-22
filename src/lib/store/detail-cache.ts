// Mobile: every opened transcript kept on the phone (IndexedDB, per Mac), so reopening any session shows it at once
// while only what is new since is fetched. Pictures the Mac left out are cached here too once fetched.
import type { CompactionInfo, SessionInfo, StoredMessage } from "@shared/protocol"
import { kvStore } from "../idb"
import { isMobileApp } from "../platform"

const DB = "kestrel-cache"
const STORES = ["details", "images", "meta"]
const MAX_DETAILS = 60
const MAX_MEM_DETAILS = 45
const MAX_IMAGES = 150

export interface CachedDetail {
  session: SessionInfo
  messages: StoredMessage[]
  compactions: CompactionInfo[]
  suggestions?: string[]
  hasOlder: boolean
  savedAt: number
}

export interface CachedImage {
  data: string
  mimeType: string
}

const details = kvStore<CachedDetail>(DB, "details", STORES)
const images = kvStore<CachedImage>(DB, "images", STORES)
const meta = kvStore<string[]>(DB, "meta", STORES)
const memDetails = new Map<string, CachedDetail>()

function putMem(key: string, d: CachedDetail) {
  memDetails.delete(key)
  memDetails.set(key, d)
  while (memDetails.size > MAX_MEM_DETAILS) {
    const oldest = memDetails.keys().next().value
    if (oldest === undefined) break
    memDetails.delete(oldest)
  }
}

/** Synchronous in-memory cache lookup so navigating to a session renders on frame 0 with no spinner. */
export function peekCachedDetail(fp: string | undefined, id: string): CachedDetail | null {
  if (!isMobileApp || !fp) return null
  const key = `${fp}:${id}`
  const d = memDetails.get(key)
  if (!d) return null
  putMem(key, d)
  return d
}

/** Most recently used first; the tail beyond `max` is evicted from `store`. */
async function touch(lru: string, key: string, max: number, evict: (k: string) => Promise<void>) {
  const list = ((await meta.get(lru)) ?? []).filter((k) => k !== key)
  list.unshift(key)
  for (const gone of list.splice(max)) await evict(gone)
  await meta.put(lru, list)
}

export async function readDetail(fp: string, id: string): Promise<CachedDetail | null> {
  if (!isMobileApp || !fp) return null
  const key = `${fp}:${id}`
  const hit = memDetails.get(key)
  if (hit) {
    putMem(key, hit)
    return hit
  }
  const d = await details.get(key)
  const valid = d && Array.isArray(d.messages) && d.session ? d : null
  if (valid) putMem(key, valid)
  return valid
}

export async function writeDetail(fp: string, id: string, d: CachedDetail) {
  if (!isMobileApp || !fp) return
  const key = `${fp}:${id}`
  putMem(key, d)
  await details.put(key, d)
  await touch(`lru:details:${fp}`, key, MAX_DETAILS, details.del)
}

export async function dropDetail(fp: string, id: string) {
  if (!fp) return
  const key = `${fp}:${id}`
  memDetails.delete(key)
  await details.del(key)
}

export async function readImage(key: string): Promise<CachedImage | null> {
  return (await images.get(key)) ?? null
}

export async function writeImage(key: string, img: CachedImage) {
  await images.put(key, img)
  await touch("lru:images", key, MAX_IMAGES, images.del)
}

/** Forgetting a Mac forgets everything cached from it. */
export async function clearDetails(fp: string | undefined) {
  if (!fp) return
  for (const k of [...memDetails.keys()]) if (k.startsWith(`${fp}:`)) memDetails.delete(k)
  for (const k of await details.keys()) if (k.startsWith(`${fp}:`)) await details.del(k)
  for (const k of await images.keys()) if (k.startsWith(`${fp}:`)) await images.del(k)
  await meta.del(`lru:details:${fp}`)
}
