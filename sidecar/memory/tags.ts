// Tag dimension registry & strict dim:value validation stored in <memoryDir>/tag-schema.json.
import fs from "node:fs";
import path from "node:path";
import type { MemorySummary, TagDimensionFormat, TagDimensionSchema, TagVocabularyEntry } from "../../shared/protocol";
import { memoryDir } from "../memory";

const VALID_FORMATS: TagDimensionFormat[] = ["text", "slug", "date", "fuzzy_date", "enum", "path"];
const DIM_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;

export const OFFICIAL_DIMENSIONS: TagDimensionSchema[] = [
  { name: "when", format: "fuzzy_date", description: "When the event/period happened: YYYY, YYYY-MM, YYYY-MM-DD, YYYY-Qn, or A..B", official: true, multi: false },
  { name: "person", format: "text", description: "Person mentioned or related to this memory (normalized name)", official: true, multi: true },
  { name: "topic", format: "path", description: "Hierarchical topic path, e.g. health/teeth or work/crm (max 4 levels)", official: true, multi: true },
];

const SINGLE_FUZZY_DATE = /^(?:\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?|-Q[1-4])?)$/;
const EXACT_DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?: (?:[01]\d|2[0-3]):[0-5]\d)?$/;
const SLUG_RE = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;
const PATH_SEG_RE = /^[\p{L}\p{N}_-]+$/u;

export function validateFuzzyDate(raw: string): boolean {
  const v = raw.normalize("NFKC").trim();
  if (!v) return false;
  if (v.includes("..")) {
    const parts = v.split("..");
    return parts.length === 2 && SINGLE_FUZZY_DATE.test(parts[0]) && SINGLE_FUZZY_DATE.test(parts[1]);
  }
  return SINGLE_FUZZY_DATE.test(v);
}

function schemaPath(): string {
  return path.join(memoryDir(), "tag-schema.json");
}

export function loadTagSchema(): TagDimensionSchema[] {
  const map = new Map<string, TagDimensionSchema>();
  for (const d of OFFICIAL_DIMENSIONS) map.set(d.name, { ...d });
  try {
    const raw = JSON.parse(fs.readFileSync(schemaPath(), "utf8"));
    const list: TagDimensionSchema[] = Array.isArray(raw) ? raw : Array.isArray(raw?.dimensions) ? raw.dimensions : [];
    for (const d of list) {
      if (!d || typeof d.name !== "string" || !DIM_NAME_RE.test(d.name) || map.has(d.name)) continue;
      if (!VALID_FORMATS.includes(d.format)) continue;
      map.set(d.name, {
        name: d.name,
        format: d.format,
        description: String(d.description ?? "").slice(0, 160),
        official: false,
        values: Array.isArray(d.values) ? d.values.filter((v) => typeof v === "string").slice(0, 50) : undefined,
        multi: d.multi !== false,
      });
    }
  } catch {}
  return [...map.values()];
}

export function saveTagSchema(dimensions: TagDimensionSchema[]) {
  const file = schemaPath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, dimensions }, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function registerDimensions(defs: Omit<TagDimensionSchema, "official">[]): { added: string[]; schema: TagDimensionSchema[] } {
  const current = loadTagSchema();
  const byName = new Map(current.map((d) => [d.name, d]));
  const added: string[] = [];
  for (const def of defs) {
    const name = String(def.name ?? "").normalize("NFKC").trim().toLowerCase();
    if (!DIM_NAME_RE.test(name)) throw new Error(`Invalid dimension name "${def.name}". Use lowercase ASCII letters/digits/hyphens starting with a letter (e.g. "mood", "company").`);
    if (!VALID_FORMATS.includes(def.format)) throw new Error(`Invalid format "${def.format}" for dimension "${name}". Must be one of: ${VALID_FORMATS.join(", ")}.`);
    const desc = String(def.description ?? "").replace(/\s+/g, " ").trim();
    if (!desc) throw new Error(`Dimension "${name}" requires a short description.`);
    if (def.format === "enum" && (!Array.isArray(def.values) || !def.values.length)) {
      throw new Error(`Enum dimension "${name}" requires a non-empty values array.`);
    }
    const existing = byName.get(name);
    if (existing) {
      if (existing.official) continue;
      if (existing.format !== def.format) {
        throw new Error(`Dimension "${name}" is already registered with format "${existing.format}" (cannot change to "${def.format}").`);
      }
      if (def.format === "enum" && def.values?.length) {
        existing.values = [...new Set([...(existing.values ?? []), ...def.values.map((v) => v.normalize("NFKC").trim()).filter(Boolean)])].slice(0, 50);
      }
      continue;
    }
    const next: TagDimensionSchema = {
      name,
      format: def.format,
      description: desc.slice(0, 160),
      official: false,
      values: def.format === "enum" ? [...new Set((def.values ?? []).map((v) => v.normalize("NFKC").trim()).filter(Boolean))].slice(0, 50) : undefined,
      multi: def.multi !== false,
    };
    byName.set(name, next);
    added.push(name);
  }
  const schema = [...byName.values()];
  if (added.length || defs.length) saveTagSchema(schema);
  return { added, schema };
}

function validateValue(dim: TagDimensionSchema, value: string): string {
  const v = value.normalize("NFKC").trim();
  if (!v || v.length > 80) throw new Error(`Tag value for "${dim.name}" must be 1–80 characters.`);
  switch (dim.format) {
    case "text":
      return v;
    case "slug": {
      const lower = v.toLowerCase();
      if (!SLUG_RE.test(lower)) throw new Error(`Tag "${dim.name}:${v}" must be a slug (letters/digits/hyphens, e.g. "${dim.name}:my-value").`);
      return lower;
    }
    case "date":
      if (!EXACT_DATE.test(v)) throw new Error(`Tag "${dim.name}:${v}" must match YYYY-MM-DD or YYYY-MM-DD HH:mm.`);
      return v;
    case "fuzzy_date":
      if (!validateFuzzyDate(v)) throw new Error(`Tag "${dim.name}:${v}" must be a fuzzy date (YYYY, YYYY-MM, YYYY-MM-DD, YYYY-Qn, or A..B).`);
      return v;
    case "enum":
      if (!dim.values?.includes(v)) throw new Error(`Tag "${dim.name}:${v}" must be one of: ${(dim.values ?? []).join(", ")}.`);
      return v;
    case "path": {
      const segs = v.toLowerCase().split("/").map((s) => s.trim()).filter(Boolean);
      if (!segs.length || segs.length > 4 || segs.some((s) => !PATH_SEG_RE.test(s))) {
        throw new Error(`Tag "${dim.name}:${v}" must be a slash path of 1–4 segments (e.g. "${dim.name}:health/teeth").`);
      }
      return segs.join("/");
    }
  }
}

export function normalizeAndValidateTags(rawTags: string[], schema = loadTagSchema()): string[] {
  const byName = new Map(schema.map((d) => [d.name, d]));
  const out: string[] = [];
  const seen = new Set<string>();
  const singleUsed = new Set<string>();
  for (const raw of rawTags) {
    if (typeof raw !== "string") throw new Error("Tags must be strings in 'dimension:value' format.");
    const cleaned = raw.normalize("NFKC").trim();
    const idx = cleaned.indexOf(":");
    if (idx <= 0 || idx === cleaned.length - 1) {
      throw new Error(`Invalid tag "${raw}". Must use "dimension:value" syntax (e.g. "person:刘芷婼", "topic:work/crm"). Known dimensions: ${[...byName.keys()].join(", ")}.`);
    }
    const dimName = cleaned.slice(0, idx).trim().toLowerCase();
    const dim = byName.get(dimName);
    if (!dim) {
      throw new Error(`Unknown tag dimension "${dimName}" in "${raw}". Reuse one of [${[...byName.keys()].join(", ")}], or register it first via defineDimensions.`);
    }
    const val = validateValue(dim, cleaned.slice(idx + 1));
    if (dim.multi === false && singleUsed.has(dimName)) {
      throw new Error(`Dimension "${dimName}" allows only one value per note.`);
    }
    singleUsed.add(dimName);
    const full = `${dimName}:${val}`;
    if (!seen.has(full)) {
      seen.add(full);
      out.push(full);
    }
  }
  return out;
}

export function tagVocabulary(memories: Pick<MemorySummary, "tags">[], schema = loadTagSchema(), maxValuesPerDim = 12): TagVocabularyEntry[] {
  const counts = new Map<string, Map<string, number>>();
  for (const d of schema) counts.set(d.name, new Map());
  for (const m of memories) {
    for (const tag of m.tags ?? []) {
      const i = tag.indexOf(":");
      if (i <= 0) continue;
      const dim = tag.slice(0, i);
      const val = tag.slice(i + 1);
      if (!counts.has(dim)) counts.set(dim, new Map());
      const map = counts.get(dim)!;
      map.set(val, (map.get(val) ?? 0) + 1);
    }
  }
  return schema.map((d) => ({
    dimension: d.name,
    format: d.format,
    description: d.description,
    official: d.official,
    values: [...(counts.get(d.name)?.entries() ?? [])]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, maxValuesPerDim)
      .map(([value, count]) => ({ value, count })),
  }));
}
