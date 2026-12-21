// Notes the agent keeps across sessions, stored as plain Markdown files the user can also read and edit:
//   ~/.kestrel/memory/<topic>/<name>.md  or  ~/.kestrel/memory/journal/{day,week,month}/<date>.md
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import type { MemoryEntry, MemoryEvidence, MemoryKind, MemorySummary } from "../shared/protocol";
import { HOME } from "./env";
import { parseFrontmatter } from "./skills";
import { atomicWrite } from "./memory/write";
export { validateMemoryInput, writeMemory, deleteMemory, type MemoryInput } from "./memory/write";

export const MEMORY_KINDS: MemoryKind[] = ["self", "person", "setting", "period", "event", "project", "rule", "knowledge", "journal"];
/** Canonical directory for each official memory kind. */
export const KIND_DIR: Record<MemoryKind, string> = {
  self: "self",
  person: "people",
  setting: "settings",
  period: "periods",
  event: "events",
  project: "projects",
  rule: "rules",
  knowledge: "knowledge",
  journal: "journal/day",
};
/** Back-compat alias. */
export const MEMORY_TYPES: MemoryKind[] = MEMORY_KINDS;

const LEGACY_TYPE_MAP: Record<string, MemoryKind> = {
  user: "self",
  feedback: "rule",
  project: "project",
  reference: "knowledge",
};

export const LIMITS = { topic: 40, name: 60, description: 200, content: 2000, journalContent: 3000, tags: 20, entries: 10000, trash: 100 };

export const hashMemory = (value: string) => createHash("sha256").update(value).digest("hex");

export function metadata<T>(value: string | undefined): T[] {
  try { const parsed = value ? JSON.parse(value) : []; return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}

export const TRASH = ".trash";

export function memoryDir(): string {
  return process.env.KESTREL_MEMORY_DIR || path.join(HOME, ".kestrel", "memory");
}

/** Lowercase, unicode-aware, dash-separated. Doubles as the path-traversal guard: never contains "/" or ".". */
export function slug(s: string, max: number): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\bksk_[A-Za-z0-9_-]{20,}\b/, "Kiro API key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{20,}/, "API key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "GitHub token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JWT"],
  [/\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S{8,}/i, "credential"],
];

export function findSecret(text: string): string | null {
  for (const [re, label] of SECRET_PATTERNS) if (re.test(text)) return label;
  return null;
}

export function resolveKind(rawKind?: string, rawType?: string, topic?: string): MemoryKind {
  if (topic?.startsWith("journal/")) return "journal";
  const k = (rawKind ?? rawType ?? "").trim().toLowerCase();
  if (MEMORY_KINDS.includes(k as MemoryKind)) return k as MemoryKind;
  return LEGACY_TYPE_MAP[k] ?? "knowledge";
}

export interface Located {
  entry: MemoryEntry;
  file: string;
}

export function deriveTitle(rawTitle: string | undefined, content: string, name: string, kind: MemoryKind, topic: string): string {
  const explicit = rawTitle?.trim();
  if (explicit) return explicit.slice(0, 80);
  if (kind === "journal") {
    if (topic === "journal/day") return `${name} 日记`;
    if (topic === "journal/week") return `${name} 周记`;
    if (topic === "journal/month") return `${name} 月记`;
  }
  const heading = content.split("\n").map((l) => l.trim()).find((l) => /^#{1,3}\s+\S/.test(l));
  if (heading) return heading.replace(/^#{1,3}\s+/, "").trim().slice(0, 80);
  return name;
}

function load(file: string, topic: string, name: string): Located | null {
  let src: string;
  let mtime: number;
  try {
    src = fs.readFileSync(file, "utf8");
    mtime = fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const { attrs, body } = parseFrontmatter(src);
  const content = body.trim();
  const modified = Date.parse(attrs.modified ?? attrs.updated ?? "");
  const created = Date.parse(attrs.created ?? "");
  const modifiedAt = Number.isFinite(modified) ? modified : mtime;
  const createdAt = Number.isFinite(created) ? created : modifiedAt;
  const kind = resolveKind(attrs.kind, attrs.type, topic);
  const locator = `${topic}/${name}`;
  const tags = metadata<string>(attrs.tags).filter((v) => typeof v === "string");
  const when = attrs.when?.trim() || undefined;
  return {
    file,
    entry: {
      id: /^mem_[a-zA-Z0-9-]+$/.test(attrs.memory_id ?? "") ? attrs.memory_id : `mem_${hashMemory(locator).slice(0, 24)}`,
      locator,
      revision: hashMemory(src),
      aliases: metadata<string>(attrs.aliases).filter((v) => typeof v === "string"),
      evidence: metadata<MemoryEvidence>(attrs.evidence).filter((e) => e && typeof e.sessionId === "string" && Number.isInteger(e.seq) && typeof e.quote === "string"),
      topic,
      name,
      title: deriveTitle(attrs.title, content, name, kind, topic),
      kind,
      type: kind,
      tags,
      ...(when ? { when } : {}),
      description: attrs.description || content.split("\n")[0]?.replace(/^#+\s*/, "").slice(0, LIMITS.description) || "",
      source: attrs.source ?? "",
      createdAt,
      modifiedAt,
      content,
    },
  };
}

function walkDir(root: string, relParts: string[], out: Located[]) {
  if (relParts.length > 3) return;
  const dir = relParts.length ? path.join(root, ...relParts) : root;
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    if (e.isDirectory()) {
      walkDir(root, [...relParts, e.name], out);
    } else if (e.isFile() && e.name.endsWith(".md") && relParts.length >= 1) {
      const topic = relParts.join("/");
      const name = e.name.slice(0, -3);
      const loaded = load(path.join(dir, e.name), topic, name);
      if (loaded) out.push(loaded);
    }
  }
}

export function scan(): Located[] {
  const out: Located[] = [];
  walkDir(memoryDir(), [], out);
  out.sort((a, b) => {
    const aOwn = a.entry.id === `mem_${hashMemory(a.entry.locator).slice(0, 24)}` ? 0 : 1;
    const bOwn = b.entry.id === `mem_${hashMemory(b.entry.locator).slice(0, 24)}` ? 0 : 1;
    return aOwn - bOwn || a.entry.locator.localeCompare(b.entry.locator);
  });
  const ids = new Set<string>();
  for (const { entry } of out) {
    if (ids.has(entry.id)) entry.id = `mem_${hashMemory(entry.locator).slice(0, 24)}`;
    ids.add(entry.id);
  }
  return out.sort((a, b) => a.entry.id.localeCompare(b.entry.id));
}

export const summary = ({ content: _c, evidence: _e, ...s }: MemoryEntry): MemorySummary => s;

export function listMemories(): MemorySummary[] {
  return scan().map((l) => summary(l.entry));
}

export function getMemory(id: string): MemoryEntry | null {
  return scan().find((l) => l.entry.id === id || l.entry.locator === id)?.entry ?? null;
}

export function allMemories(): MemoryEntry[] {
  return scan().map((l) => l.entry);
}

/** Migration never rewrites the body or dates. A byte-for-byte backup is kept before adding identity. */
export function migrateMemories(): number {
  let count = 0;
  for (const l of scan()) {
    const original = fs.readFileSync(l.file, "utf8");
    const { attrs } = parseFrontmatter(original);
    if (attrs.memory_id === l.entry.id) continue;
    const backup = path.join(memoryDir(), ".migration-v2", l.entry.topic, `${l.entry.name}.md`);
    fs.mkdirSync(path.dirname(backup), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, original, { mode: 0o600, flag: "wx" });
    const hasDate = Number.isFinite(Date.parse(attrs.modified ?? ""));
    const fields = `memory_id: "${l.entry.id}"\nschema: "2"\n` + (hasDate ? "" : `modified: "${new Date(l.entry.modifiedAt).toISOString()}"\n`);
    const header = original.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    const preserved = (header?.[1] ?? "").replace(/^(?:memory_id|schema):.*(?:\r?\n|$)/gm, "");
    const next = header
      ? `---\n${fields}${hasDate ? preserved : preserved.replace(/^modified:.*(?:\r?\n|$)/gm, "")}\n---\n${original.slice(header[0].length)}`
      : `---\n${fields}---\n${original}`;
    atomicWrite(l.file, next);
    count++;
  }
  return count;
}

export function memoryEpoch(): string {
  try { return fs.readFileSync(path.join(memoryDir(), ".deletion-epoch"), "utf8"); } catch { return ""; }
}

export function memorySnapshot(): string {
  return hashMemory(memoryEpoch() + allMemories().map((m) => `${m.id}:${m.revision}`).join("|"));
}

export function ageLabel(modifiedAt: number, now = Date.now()): string {
  const days = Math.floor((now - modifiedAt) / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}
