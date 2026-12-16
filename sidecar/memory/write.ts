// Saving and deleting memory files: strict kind/tag validation, secret checks, atomic writes, and trash.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { MemoryEntry, MemoryEvidence, MemoryKind, MemorySummary, TagDimensionSchema } from "../../shared/protocol";
import { logger } from "../log";
import { MEMORY_KINDS, KIND_DIR, LIMITS, deriveTitle, hashMemory, TRASH, memoryDir, slug, findSecret, scan, summary, type Located } from "../memory";
import { loadTagSchema, normalizeAndValidateTags, registerDimensions, validateFuzzyDate } from "./tags";

export interface MemoryInput {
  aliases?: string[];
  evidence?: MemoryEvidence[];
  topic?: string;
  name: string;
  title?: string;
  kind?: MemoryKind;
  /** Back-compat alias for `kind`. */
  type?: MemoryKind;
  tags?: string[];
  when?: string;
  defineDimensions?: Omit<TagDimensionSchema, "official">[];
  description: string;
  content: string;
}

const JOURNAL_TOPIC_RE = /^journal\/(day|week|month)$/;
const JOURNAL_NAME_RE: Record<string, RegExp> = {
  day: /^\d{4}-\d{2}-\d{2}$/,
  week: /^\d{4}-\d{2}-\d{2}$/,
  month: /^\d{4}-\d{2}$/,
};

export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function validateMemoryInput(
  input: MemoryInput,
  opts: { allowJournalWrite?: boolean } = {},
): { topic: string; name: string; title: string; kind: MemoryKind; description: string; content: string; tags: string[]; when?: string } {
  const kind = (input.kind ?? input.type) as MemoryKind;
  if (!MEMORY_KINDS.includes(kind)) {
    throw new Error(`kind must be one of: ${MEMORY_KINDS.join(", ")} (got "${String(kind)}"). Examples: "person", "event", "rule", "project", "self", "knowledge".`);
  }
  const rawTopic = String(input.topic ?? "").trim().toLowerCase();
  let topic: string;
  let name: string;
  if (kind === "journal" || rawTopic.startsWith("journal/")) {
    if (!opts.allowJournalWrite) {
      throw new Error("Journal entries (journal/day|week|month/*) are read-only in chat and can only be written by the journal routine.");
    }
    const jm = JOURNAL_TOPIC_RE.exec(rawTopic);
    if (!jm) throw new Error('Journal topic must be "journal/day", "journal/week", or "journal/month".');
    topic = rawTopic;
    name = String(input.name ?? "").trim();
    if (!JOURNAL_NAME_RE[jm[1]].test(name)) {
      throw new Error(`Invalid journal name "${name}" for ${topic}. Expected ${jm[1] === "month" ? "YYYY-MM" : "YYYY-MM-DD"}.`);
    }
  } else {
    topic = slug(input.topic?.trim() || KIND_DIR[kind], LIMITS.topic);
    name = slug(input.name, LIMITS.name);
    if (!topic) throw new Error("topic must contain letters or digits");
    if (!name) throw new Error("name must contain letters or digits");
  }
  const description = oneLine(input.description);
  const content = input.content.trim();
  if (!description) throw new Error("description is required: one line saying what the note is about");
  if (description.length > LIMITS.description) throw new Error(`description is ${description.length} characters; keep it under ${LIMITS.description}`);
  if (!content) throw new Error("content is required");
  const maxContent = kind === "journal" ? LIMITS.journalContent : LIMITS.content;
  if (content.length > maxContent) {
    throw new Error(`content is ${content.length} characters; keep ${kind === "journal" ? "journal" : "a note"} under ${maxContent} characters, or split details into separate notes`);
  }
  const when = input.when?.trim() || undefined;
  if (when && !validateFuzzyDate(when)) {
    throw new Error(`Invalid when "${when}". Use YYYY, YYYY-MM, YYYY-MM-DD, YYYY-Qn, or A..B (e.g. "2025-10" or "2024-09..2025-07").`);
  }
  if (kind === "event" && !when) {
    throw new Error('kind "event" requires a "when" field (e.g. "2026-12-10" or "2025-Q3").');
  }
  if (input.aliases && (!Array.isArray(input.aliases) || input.aliases.length > 30 || input.aliases.some((a) => typeof a !== "string" || a.length > 120))) {
    throw new Error("Invalid memory aliases");
  }
  if (input.evidence && (!Array.isArray(input.evidence) || input.evidence.some((e) => !e || typeof e.sessionId !== "string" || !Number.isInteger(e.seq) || typeof e.quote !== "string"))) {
    throw new Error("Invalid memory evidence");
  }
  const schema = input.defineDimensions?.length ? registerDimensions(input.defineDimensions).schema : loadTagSchema();
  const rawTags = Array.isArray(input.tags) ? input.tags : [];
  if (rawTags.length > LIMITS.tags) throw new Error(`Too many tags (${rawTags.length}); keep at most ${LIMITS.tags} tags.`);
  // Drop redundant when:<same> tag when `when` already holds the date.
  const tags = normalizeAndValidateTags(rawTags, schema).filter((t) => !(when && t === `when:${when}`));
  const title = deriveTitle(input.title, content, name, kind, topic);
  const secret = findSecret(`${title}\n${description}\n${content}\n${JSON.stringify({ aliases: input.aliases, evidence: input.evidence, tags })}`);
  if (secret) throw new Error(`Refusing to save: this looks like it contains a secret (${secret}). Describe where it lives instead of storing its value.`);
  return { topic, name, title, kind, description, content, tags, when };
}

export const field = (k: string, v: string) => `${k}: "${oneLine(v)}"`;

export function atomicWrite(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${randomUUID()}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function dropEmptyTopicDir(file: string) {
  let dir = path.dirname(file);
  const root = path.resolve(memoryDir());
  while (path.resolve(dir) !== root) {
    try { fs.rmdirSync(dir); } catch { break; }
    dir = path.dirname(dir);
  }
}

export function trash(l: Located) {
  const dir = path.join(memoryDir(), TRASH);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const safeName = `${Date.now()}-${l.entry.topic.replace(/\//g, "-")}-${l.entry.name}.md`;
  fs.renameSync(l.file, path.join(dir, safeName));
  logger("memory").info("a note was moved to the trash", { locator: l.entry.locator });
  dropEmptyTopicDir(l.file);
  const old = fs.readdirSync(dir).sort();
  for (const f of old.slice(0, Math.max(0, old.length - LIMITS.trash))) fs.rmSync(path.join(dir, f), { force: true });
}

export function writeMemory(
  input: MemoryInput,
  opts: { source?: string; from?: string; expectedRevision?: string; allowJournalWrite?: boolean } = {},
): { entry: MemoryEntry; created: boolean } {
  const v = validateMemoryInput(input, { allowJournalWrite: opts.allowJournalWrite });
  const all = scan();
  const locator = `${v.topic}/${v.name}`;
  const existing = all.find((l) => l.entry.locator === locator);
  const prev = opts.from ? all.find((l) => l.entry.id === opts.from || l.entry.locator === opts.from) : undefined;
  if (opts.from && !prev) throw new Error(`Memory ${opts.from} no longer exists`);
  if (prev && existing && prev.entry.id !== existing.entry.id) throw new Error(`A memory named ${locator} already exists`);
  if (!existing && !prev && all.length >= LIMITS.entries) {
    throw new Error(`Memory is full (${LIMITS.entries} notes). Delete or merge obsolete notes first.`);
  }
  const target = existing ?? prev;
  if (target && opts.expectedRevision !== target.entry.revision) {
    throw new Error("Memory changed or was not read. Call memory_read on it first and retry.");
  }
  const id = target?.entry.id ?? `mem_${randomUUID()}`;
  const aliases = [...new Set((input.aliases ?? target?.entry.aliases ?? []).map((a) => a.normalize("NFKC").trim()).filter(Boolean))].slice(0, 30);
  const evidence = [...(target?.entry.evidence ?? []), ...(input.evidence ?? [])]
    .filter((e, i, a) => a.findIndex((x) => x.sessionId === e.sessionId && x.seq === e.seq && x.quote === e.quote) === i).slice(-40);
  if (findSecret(JSON.stringify({ aliases, evidence }))) throw new Error("Refusing to save credentials in memory metadata");
  if (target) {
    const history = path.join(memoryDir(), ".history", id, `${target.entry.revision}.md`);
    fs.mkdirSync(path.dirname(history), { recursive: true, mode: 0o700 });
    fs.copyFileSync(target.file, history);
    fs.chmodSync(history, 0o600);
  }
  const file = existing?.file ?? path.join(memoryDir(), ...v.topic.split("/"), `${v.name}.md`);
  const modifiedAt = Date.now();
  const createdAt = target?.entry.createdAt ?? modifiedAt;
  const source = opts.source ?? target?.entry.source ?? "";
  const tags = input.tags !== undefined ? v.tags : (target?.entry.tags ?? []);
  const when = input.when !== undefined ? v.when : target?.entry.when;
  const title = input.title?.trim() ? v.title : (target?.entry.title && target.entry.title !== target.entry.name ? target.entry.title : v.title);
  const text = [
    "---",
    field("memory_id", id),
    field("schema", "3"),
    field("kind", v.kind),
    field("type", v.kind),
    field("name", v.name),
    field("title", title),
    field("description", v.description),
    field("aliases", JSON.stringify(aliases)),
    field("tags", JSON.stringify(tags)),
    ...(when ? [field("when", when)] : []),
    field("evidence", JSON.stringify(evidence)),
    ...(source ? [field("source", source)] : []),
    field("created", new Date(createdAt).toISOString()),
    field("modified", new Date(modifiedAt).toISOString()),
    "---",
    "",
    v.content,
    "",
  ].join("\n");
  atomicWrite(file, text);
  if (prev && prev.file !== file) {
    fs.rmSync(prev.file, { force: true });
    dropEmptyTopicDir(prev.file);
  }
  return {
    created: !existing && !prev,
    entry: {
      id, locator, revision: hashMemory(text), aliases, evidence, topic: v.topic, name: v.name, title,
      kind: v.kind, type: v.kind, tags, ...(when ? { when } : {}), description: v.description,
      source, createdAt, modifiedAt, content: v.content,
    },
  };
}

export function deleteMemory(id: string, opts: { allowJournalWrite?: boolean } = {}): MemorySummary {
  const l = scan().find((x) => x.entry.id === id || x.entry.locator === id);
  if (!l) throw new Error(`No memory ${id}`);
  if (l.entry.kind === "journal" && !opts.allowJournalWrite) {
    throw new Error("Journal entries cannot be deleted from chat.");
  }
  atomicWrite(path.join(memoryDir(), ".deletion-epoch"), randomUUID());
  trash(l);
  return summary(l.entry);
}
