// Safe file inspection for previewing attached session files and desktop local files.
import fs from "node:fs";
import path from "node:path";
import type { FileAttachment, FilePreview } from "../shared/protocol";
import * as store from "./db";
import { sessionUploadDir, uploadRoot } from "./uploads";

export const PREVIEW_TEXT_MAX_BYTES = 256 * 1024;
const PREVIEW_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const SNIFF_BYTES = 8192;

const RASTER_MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
};

const KNOWN_MIMES: Record<string, string> = {
  ...RASTER_MIMES,
  ".svg": "image/svg+xml",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".mdx": "text/markdown",
  ".json": "application/json",
  ".jsonl": "application/x-ndjson",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".xml": "application/xml",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".scss": "text/x-scss",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".jsx": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".py": "text/x-python",
  ".rs": "text/x-rust",
  ".go": "text/x-go",
  ".java": "text/x-java",
  ".kt": "text/x-kotlin",
  ".swift": "text/x-swift",
  ".c": "text/x-c",
  ".h": "text/x-c",
  ".cpp": "text/x-c++",
  ".hpp": "text/x-c++",
  ".cs": "text/x-csharp",
  ".rb": "text/x-ruby",
  ".php": "text/x-php",
  ".sh": "text/x-shellscript",
  ".zsh": "text/x-shellscript",
  ".bash": "text/x-shellscript",
  ".ps1": "text/x-powershell",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".toml": "application/toml",
  ".ini": "text/plain",
  ".sql": "application/sql",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tar": "application/x-tar",
  ".7z": "application/x-7z-compressed",
  ".rar": "application/vnd.rar",
  ".dmg": "application/x-apple-diskimage",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".dll": "application/vnd.microsoft.portable-executable",
  ".wasm": "application/wasm",
  ".sqlite": "application/vnd.sqlite3",
  ".db": "application/vnd.sqlite3",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const BINARY_EXTS = new Set([
  ".pdf", ".zip", ".gz", ".tgz", ".bz2", ".xz", ".tar", ".7z", ".rar", ".dmg", ".iso", ".pkg",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".dat", ".o", ".a", ".lib", ".obj", ".pyc", ".class", ".wasm",
  ".sqlite", ".sqlite3", ".db", ".heic", ".heif", ".tiff", ".tif", ".psd",
  ".mp3", ".wav", ".flac", ".aac", ".ogg", ".m4a", ".mp4", ".mov", ".avi", ".mkv", ".webm",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".woff", ".woff2", ".ttf", ".otf",
]);

function inferMime(fileName: string, fallback?: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (KNOWN_MIMES[ext]) return KNOWN_MIMES[ext];
  if (fallback && fallback !== "application/octet-stream") return fallback;
  return "application/octet-stream";
}

function trimIncompleteUtf8(buf: Uint8Array, truncated: boolean): Uint8Array {
  if (!truncated || buf.length === 0 || buf[buf.length - 1] < 0x80) return buf;
  let i = buf.length - 1;
  const stop = Math.max(0, buf.length - 4);
  while (i > stop && (buf[i] & 0xc0) === 0x80) i--;
  const lead = buf[i];
  if ((lead & 0xc0) === 0x80) return buf;
  const expected = (lead & 0xf8) === 0xf0 ? 4 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xe0) === 0xc0 ? 2 : 1;
  return buf.length - i < expected ? buf.subarray(0, i) : buf;
}

function decodeTextBuffer(raw: Uint8Array, truncated: boolean): string | null {
  if (raw.length === 0) return "";
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
    const evenLen = raw.length - (raw.length % 2);
    return new TextDecoder("utf-16le", { fatal: false }).decode(raw.subarray(2, evenLen));
  }
  if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    const evenLen = raw.length - (raw.length % 2);
    return new TextDecoder("utf-16be", { fatal: false }).decode(raw.subarray(2, evenLen));
  }
  const sample = raw.subarray(0, Math.min(raw.length, SNIFF_BYTES));
  let controls = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return null;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 27) controls++;
  }
  if (sample.length > 0 && controls / sample.length > 0.05) return null;
  try {
    const clean = trimIncompleteUtf8(raw, truncated);
    return new TextDecoder("utf-8", { fatal: true }).decode(clean);
  } catch {
    return null;
  }
}

function readHead(filePath: string, maxBytes: number): Uint8Array {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

export function inspectLocalFile(
  filePath: string,
  opts: { name?: string; mimeType?: string; includePath?: boolean } = {},
): FilePreview {
  const abs = path.resolve(String(filePath));
  const stat = fs.statSync(abs);
  const name = opts.name || path.basename(abs) || abs;
  const shownPath = opts.includePath === false ? undefined : abs;
  if (stat.isDirectory()) {
    return { kind: "directory", name, path: shownPath, mimeType: "inode/directory", size: 0, mtimeMs: stat.mtimeMs };
  }
  const ext = path.extname(name).toLowerCase();
  const mimeType = inferMime(name, opts.mimeType);
  if (RASTER_MIMES[ext] && stat.size <= PREVIEW_IMAGE_MAX_BYTES) {
    const data = fs.readFileSync(abs).toString("base64");
    return { kind: "image", name, path: shownPath, mimeType: RASTER_MIMES[ext], size: stat.size, mtimeMs: stat.mtimeMs, data };
  }
  if (BINARY_EXTS.has(ext)) {
    return { kind: "binary", name, path: shownPath, mimeType, size: stat.size, mtimeMs: stat.mtimeMs };
  }
  const toRead = Math.min(stat.size, PREVIEW_TEXT_MAX_BYTES);
  const truncated = stat.size > PREVIEW_TEXT_MAX_BYTES;
  const head = toRead > 0 ? readHead(abs, toRead) : new Uint8Array(0);
  const decoded = decodeTextBuffer(head, truncated);
  if (decoded === null) {
    return { kind: "binary", name, path: shownPath, mimeType, size: stat.size, mtimeMs: stat.mtimeMs };
  }
  return { kind: "text", name, path: shownPath, mimeType, size: stat.size, mtimeMs: stat.mtimeMs, text: decoded, truncated };
}

const inside = (p: string, root: string) =>
  p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

export function sessionFilePreview(
  dataDir: string,
  params: { id: string; seq?: number; index?: number; name?: string; remote?: boolean },
): FilePreview | null {
  let att: FileAttachment | undefined;
  let targetPath: string | undefined;
  if (typeof params.seq === "number" && typeof params.index === "number") {
    const stored = store.loadMessage(params.id, params.seq);
    if (!stored || stored.message.role !== "user") return null;
    att = stored.message.files?.[params.index];
    if (!att?.path) return null;
    targetPath = path.resolve(att.path);
  } else if (typeof params.name === "string" && params.name.trim()) {
    const dir = sessionUploadDir(dataDir, params.id);
    const candidate = path.resolve(dir, path.basename(params.name));
    if (!fs.existsSync(candidate)) return null;
    const rootReal = fs.realpathSync(uploadRoot(dataDir));
    const candReal = fs.realpathSync(candidate);
    if (!inside(candReal, rootReal)) return null;
    targetPath = candReal;
    att = { path: candReal, name: path.basename(params.name), mimeType: inferMime(params.name), size: 0 };
  }
  if (!targetPath || !att || !fs.existsSync(targetPath)) return null;
  return inspectLocalFile(targetPath, { name: att.name, mimeType: att.mimeType, includePath: !params.remote });
}
