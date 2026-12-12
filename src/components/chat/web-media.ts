// Extract verified web sources and image URLs from session tool results.
// Restricting rendered Markdown images to URLs returned by web tools prevents
// prompt-injected Markdown image exfiltration against local files.
import type { StoredMessage } from "@shared/protocol"

export interface WebSource {
  url: string
  title?: string
}

export interface WebImage {
  url: string
  description?: string
}

export interface TurnMedia {
  sources: WebSource[]
  images: WebImage[]
}

export function normalizeHttpUrl(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  try {
    const u = new URL(s)
    if (u.protocol !== "http:" && u.protocol !== "https:") return null
    return u.href
  } catch {
    return null
  }
}

function readToolMedia(msg: StoredMessage["message"]): TurnMedia | null {
  if (msg.role !== "toolResult" || msg.isError) return null
  if (msg.toolName !== "web_search" && msg.toolName !== "web_fetch") return null
  const d = msg.details as any
  if (!d) return null
  const sources: WebSource[] = []
  const images: WebImage[] = []
  if (msg.toolName === "web_search" && Array.isArray(d.results)) {
    for (const r of d.results) {
      const url = typeof r?.url === "string" ? normalizeHttpUrl(r.url) : null
      if (url) sources.push({ url, title: typeof r.title === "string" ? r.title : undefined })
    }
  } else if (msg.toolName === "web_fetch" && typeof d.url === "string") {
    const url = normalizeHttpUrl(d.url)
    if (url) sources.push({ url, title: typeof d.title === "string" ? d.title : undefined })
  }
  if (Array.isArray(d.images)) {
    for (const img of d.images) {
      const rawUrl = typeof img === "string" ? img : img?.url
      const url = typeof rawUrl === "string" ? normalizeHttpUrl(rawUrl) : null
      if (!url) continue
      const description = typeof img === "object" && typeof img?.description === "string" ? img.description : undefined
      images.push(description ? { url, description } : { url })
    }
  }
  return sources.length || images.length ? { sources, images } : null
}

/** All image URLs explicitly returned by web tools in this session (normalized). */
export function collectAllowedImageUrls(messages: StoredMessage[]): Set<string> {
  const allowed = new Set<string>()
  for (const s of messages) {
    const media = readToolMedia(s.message)
    if (!media) continue
    for (const img of media.images) allowed.add(img.url)
  }
  return allowed
}

/** Deduplicated web sources and images per turn, indexed by the turn's reply message seq. */
export function collectTurnMedia(messages: StoredMessage[]): Map<number, TurnMedia> {
  const bySeq = new Map<number, TurnMedia>()
  let sources: WebSource[] = []
  let images: WebImage[] = []
  let seenSources = new Set<string>()
  let seenImages = new Set<string>()

  const reset = () => {
    sources = []
    images = []
    seenSources = new Set()
    seenImages = new Set()
  }

  for (const s of messages) {
    const m = s.message
    if (m.role === "user" && !m.merge) {
      reset()
      continue
    }
    const media = readToolMedia(m)
    if (media) {
      for (const src of media.sources) {
        if (seenSources.has(src.url)) continue
        seenSources.add(src.url)
        sources.push(src)
      }
      for (const img of media.images) {
        if (seenImages.has(img.url)) continue
        seenImages.add(img.url)
        images.push(img)
      }
      continue
    }
    if (m.role === "assistant" && m.stopReason !== "toolUse" && (sources.length || images.length)) {
      bySeq.set(s.seq, { sources: [...sources], images: [...images] })
    }
  }
  return bySeq
}
