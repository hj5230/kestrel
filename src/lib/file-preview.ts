// Unified state and loaders for zooming images, syntax-highlighted/Markdown text files, and binary file metadata.
import { signal } from "@preact/signals"
import type { FileAttachment, FilePreview } from "@shared/protocol"
import type { StagedFile } from "./api"
import { Events, invoke } from "./application"
import { locale } from "./i18n"
import { isMobileApp } from "./platform"

export interface OriginBox {
  x: number
  y: number
  width: number
  height: number
}

export type PreviewContent =
  | { kind: "image"; src: string; alt?: string }
  | { kind: "loading"; name: string }
  | { kind: "file"; file: FilePreview }

export interface ActivePreview {
  id: number
  origin: OriginBox | null
  content: PreviewContent
}

const PREVIEW_TEXT_MAX_BYTES = 256 * 1024
export const PREVIEW_TEXT_SHOWN_LABEL = "256 KB"
const PREVIEW_IMAGE_MAX_BYTES = 20 * 1024 * 1024
const SNIFF_BYTES = 8192

const RASTER_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"])
const BINARY_EXTS = new Set([
  "pdf", "zip", "gz", "tgz", "bz2", "xz", "tar", "7z", "rar", "dmg", "iso", "pkg",
  "exe", "dll", "so", "dylib", "bin", "dat", "o", "a", "lib", "obj", "pyc", "class", "wasm",
  "sqlite", "sqlite3", "db", "heic", "heif", "tiff", "tif", "psd",
  "mp3", "wav", "flac", "aac", "ogg", "m4a", "mp4", "mov", "avi", "mkv", "webm",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "woff", "woff2", "ttf", "otf",
])

let nextPreviewId = 1
export const activePreview = signal<ActivePreview | null>(null)

export function boxFromElement(el: Element | null | undefined): OriginBox | null {
  if (!el || typeof el.getBoundingClientRect !== "function") return null
  const r = el.getBoundingClientRect()
  if (r.width <= 0 && r.height <= 0) return null
  return { x: r.left, y: r.top, width: r.width, height: r.height }
}

export function closeMediaPreview() {
  activePreview.value = null
}

export function openImagePreview(src: string, alt?: string, origin?: Element | OriginBox | null) {
  const box = origin && "x" in origin ? origin : boxFromElement(origin as Element | null)
  activePreview.value = { id: nextPreviewId++, origin: box, content: { kind: "image", src, alt } }
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".")
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : ""
}

export function isMarkdownFile(name: string, mimeType?: string): boolean {
  if (mimeType === "text/markdown") return true
  const ext = extOf(name)
  return ext === "md" || ext === "markdown" || ext === "mdx"
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function formatModifiedTime(mtimeMs: number): string {
  return new Date(mtimeMs).toLocaleString(locale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function trimIncompleteUtf8(buf: Uint8Array, truncated: boolean): Uint8Array {
  if (!truncated || buf.length === 0 || buf[buf.length - 1] < 0x80) return buf
  let i = buf.length - 1
  const stop = Math.max(0, buf.length - 4)
  while (i > stop && (buf[i] & 0xc0) === 0x80) i--
  const lead = buf[i]
  if ((lead & 0xc0) === 0x80) return buf
  const expected = (lead & 0xf8) === 0xf0 ? 4 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xe0) === 0xc0 ? 2 : 1
  return buf.length - i < expected ? buf.subarray(0, i) : buf
}

function decodeTextBytes(raw: Uint8Array, truncated: boolean): string | null {
  if (raw.length === 0) return ""
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(raw.subarray(2, raw.length - (raw.length % 2)))
  }
  if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(raw.subarray(2, raw.length - (raw.length % 2)))
  }
  const sample = raw.subarray(0, Math.min(raw.length, SNIFF_BYTES))
  let controls = 0
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i]
    if (b === 0) return null
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 27) controls++
  }
  if (sample.length > 0 && controls / sample.length > 0.05) return null
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(trimIncompleteUtf8(raw, truncated))
  } catch {
    return null
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export async function inspectBrowserFile(file: File): Promise<FilePreview> {
  const ext = extOf(file.name)
  const mimeType = file.type || (isMarkdownFile(file.name) ? "text/markdown" : "application/octet-stream")
  const mtimeMs = file.lastModified || undefined
  if ((file.type.startsWith("image/") || RASTER_EXTS.has(ext)) && ext !== "svg" && file.size <= PREVIEW_IMAGE_MAX_BYTES) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    return { kind: "image", name: file.name, mimeType: file.type || `image/${ext === "jpg" ? "jpeg" : ext}`, size: file.size, mtimeMs, data: bytesToBase64(bytes) }
  }
  if (BINARY_EXTS.has(ext)) {
    return { kind: "binary", name: file.name, mimeType, size: file.size, mtimeMs }
  }
  const truncated = file.size > PREVIEW_TEXT_MAX_BYTES
  const head = new Uint8Array(await file.slice(0, PREVIEW_TEXT_MAX_BYTES).arrayBuffer())
  const text = decodeTextBytes(head, truncated)
  if (text === null) return { kind: "binary", name: file.name, mimeType, size: file.size, mtimeMs }
  return { kind: "text", name: file.name, mimeType, size: file.size, mtimeMs, text, truncated }
}

function openLoadedPreview(id: number, origin: OriginBox | null, loaded: FilePreview) {
  if (activePreview.peek()?.id !== id) return
  if (loaded.kind === "image" && loaded.data) {
    activePreview.value = { id, origin, content: { kind: "image", src: `data:${loaded.mimeType};base64,${loaded.data}`, alt: loaded.name } }
    return
  }
  activePreview.value = { id, origin, content: { kind: "file", file: loaded } }
}

function fallbackBinary(att: { name: string; mimeType?: string; size?: number; path?: string }): FilePreview {
  return {
    kind: "binary",
    name: att.name,
    path: !isMobileApp ? att.path : undefined,
    mimeType: att.mimeType || "application/octet-stream",
    size: att.size ?? 0,
  }
}

export function openSessionFilePreview(
  params: { sessionId: string | null; seq: number; index: number; attachment: FileAttachment },
  origin?: Element | null,
) {
  const box = boxFromElement(origin)
  const id = nextPreviewId++
  activePreview.value = { id, origin: box, content: { kind: "loading", name: params.attachment.name } }
  const load =
    params.sessionId && params.seq >= 0
      ? invoke(Events["sessions.file"], { id: params.sessionId, seq: params.seq, index: params.index })
      : !isMobileApp && params.attachment.path
        ? invoke(Events["files.preview"], { path: params.attachment.path })
        : Promise.resolve(null)
  void load
    .then((res) => openLoadedPreview(id, box, res ?? fallbackBinary(params.attachment)))
    .catch(() => openLoadedPreview(id, box, fallbackBinary(params.attachment)))
}

export function openStagedFilePreview(file: StagedFile, sessionId: string | null, origin?: Element | null) {
  const box = boxFromElement(origin)
  const id = nextPreviewId++
  activePreview.value = { id, origin: box, content: { kind: "loading", name: file.name } }
  const load: Promise<FilePreview | null> = file.file
    ? inspectBrowserFile(file.file)
    : file.stored && sessionId
      ? invoke(Events["sessions.file"], { id: sessionId, name: file.stored.name })
      : !isMobileApp && (file.path || file.stored?.path)
        ? invoke(Events["files.preview"], { path: (file.path ?? file.stored?.path)! })
        : Promise.resolve(null)
  void load
    .then((res) => openLoadedPreview(id, box, res ?? fallbackBinary({ name: file.name, size: file.size ?? file.stored?.size, mimeType: file.stored?.mimeType, path: file.path ?? file.stored?.path })))
    .catch(() => openLoadedPreview(id, box, fallbackBinary({ name: file.name, size: file.size ?? file.stored?.size, mimeType: file.stored?.mimeType, path: file.path ?? file.stored?.path })))
}

export async function openLocalPathPreview(filePath: string, origin?: Element | null): Promise<"previewed" | "directory"> {
  if (isMobileApp) return "previewed"
  const res = await invoke(Events["files.preview"], { path: filePath })
  if (res.kind === "directory") return "directory"
  const box = boxFromElement(origin)
  const id = nextPreviewId++
  if (res.kind === "image" && res.data) {
    activePreview.value = { id, origin: box, content: { kind: "image", src: `data:${res.mimeType};base64,${res.data}`, alt: res.name } }
  } else {
    activePreview.value = { id, origin: box, content: { kind: "file", file: res } }
  }
  return "previewed"
}
