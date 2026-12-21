// Memory tools: memory_recall (0-arg 5-channel recommender), memory_search (3-channel + rerank),
// memory_read (CTR attribution, no raw SHA), memory_write (strict kind/tag schema), memory_delete.
import { Type } from "typebox";
import type { MemoryKind, TagDimensionFormat } from "../../shared/protocol";
import * as store from "../db";
import { emit } from "../hub";
import { deleteMemory, getMemory, KIND_DIR, MEMORY_KINDS, writeMemory } from "../memory";
import { discloseSearchResults, indexMemories, recallMemory } from "../memory-retrieval";
import { createRecallWindowState, runMemoryRecall } from "../memory/recall";
import { text, defineTool, type KestrelTool, type ToolContext } from "./types";

const KIND = Type.Union(MEMORY_KINDS.map((t) => Type.Literal(t)));
const DIM_FORMAT = Type.Union(["text", "slug", "date", "fuzzy_date", "enum", "path"].map((f) => Type.Literal(f)));

export function memoryTools(ctx: ToolContext, opts: { readOnly: boolean; includeRecall?: boolean }): KestrelTool[] {
  const read = ctx.readMemories ?? new Map<string, string>();
  const recallState = ctx.recallState ?? createRecallWindowState();
  const caller = ctx.callerTag ?? "foreground";
  const allowJournalWrite = !!ctx.allowJournalWrite;

  const recall = defineTool({
    name: "memory_recall",
    label: "Recall memory",
    category: "meta",
    description:
      "Get recommended memories and relevant past conversation snippets for this turn (related past sessions, mentioned people/entities, semantic context notes above threshold, user boundaries/rules, and current state). " +
      "STRONGLY RECOMMENDED: Call this once at the start of every turn before answering, unless the user's message obviously needs zero personal or historical context (e.g. '1+1=?'). Takes no arguments.",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const s = ctx.settings();
      const recentMessages = ctx.recentMessages?.() ?? [];
      const res = await runMemoryRecall({
        settings: s,
        sessionId: ctx.sessionId,
        recentMessages,
        windowState: recallState,
        readMemories: read,
        signal,
      });
      return { content: text(res.text), details: res.details };
    },
  });

  const search = defineTool({
    name: "memory_search",
    label: "Search memory",
    category: "meta",
    description:
      "Multi-channel search across saved memories (dense embeddings + lexical + tag/alias exact match + rerank). " +
      "Always returns top results with relevance scores (never drops everything silently). Use memory_read with explicit ids to open titles.",
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 4000, description: "Natural-language query, names, aliases, or keywords" }),
      kind: Type.Optional(KIND),
      tags: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 10, description: "Filter by dim:value tags (e.g. ['person:刘芷婼', 'topic:work/crm'])" })),
      when: Type.Optional(Type.String({ description: "Filter by fuzzy date substring (e.g. '2026-12' or '2025')" })),
      topic: Type.Optional(Type.String({ description: "Optionally narrow to a folder/topic prefix" })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 30 })),
    }),
    async execute(_id, params, signal) {
      const t0 = performance.now();
      const s = ctx.settings();
      const result = await recallMemory(s, params.query, {
        topic: params.topic,
        kind: params.kind as MemoryKind | undefined,
        tags: params.tags,
        when: params.when,
        limit: params.limit ?? 10,
        signal,
      });
      const ms = Math.round(performance.now() - t0);
      const topScores = result.hits.slice(0, 5).map((h) => Number(h.score.toFixed(3)));
      store.recordMemoryEvent(
        "search",
        {
          query: params.query.slice(0, 200),
          filters: { kind: params.kind, tags: params.tags, when: params.when, topic: params.topic },
          channelHits: result.channelHits,
          returnedCount: result.hits.length,
          topScores,
          fallbackUsed: result.fallbackUsed,
        },
        { sessionId: ctx.sessionId, durationMs: ms },
      );
      return {
        content: text(discloseSearchResults(result, read, { fallbackUsed: result.fallbackUsed })),
        details: { hits: result.hits.map((h) => ({ id: h.note.id, score: h.score })), fallbackUsed: result.fallbackUsed },
      };
    },
  });

  const open = defineTool({
    name: "memory_read",
    label: "Read memory",
    category: "meta",
    description: "Read full content of one or more memories by stable id or locator (e.g. 'self/current', 'journal/day/2026-12-14', 'mem_...'). Never pass an empty ids array.",
    parameters: Type.Object({ ids: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 20 }) }),
    async execute(_id, params) {
      const now = Date.now();
      const notes = params.ids.map((id) => {
        const m = getMemory(id);
        if (!m) throw new Error(`No memory "${id}". Use memory_search to find its current id.`);
        return m;
      });
      const attribution: Record<string, unknown>[] = [];
      for (const m of notes) {
        read.set(m.id, m.revision);
        recallState.opened.add(m.id);
        const exp = recallState.exposed.get(m.id);
        attribution.push(
          exp
            ? { id: m.id, locator: m.locator, source: "recall", recallChannel: exp.channel, lagMs: Math.max(0, now - exp.at) }
            : { id: m.id, locator: m.locator, source: "direct_or_search" },
        );
      }
      store.recordOpens(notes.map((m) => m.id), now);
      store.recordMemoryEvent("read", { ids: notes.map((m) => m.id), attribution }, { sessionId: ctx.sessionId });
      // Omit raw 64-char SHA revision from LLM output; keep rule notes authoritative (not downgraded).
      const payload = notes.map(({ revision: _rev, type: _t, ...rest }) => ({
        ...rest,
        authority: rest.kind === "rule" ? "user_boundary_with_context" : "historical_memory",
      }));
      return { content: text(JSON.stringify({ memories: payload }, null, 2)), details: { ids: notes.map((m) => m.id) } };
    },
  });

  const base: KestrelTool[] = opts.includeRecall !== false ? [recall, search, open] : [search, open];
  if (opts.readOnly) return base;

  const write = defineTool({
    name: "memory_write",
    label: "Save memory",
    category: "meta",
    description:
      `Create or update a memory note (max 2000 chars; split details into separate notes). ` +
      `Required kind must be one of: ${MEMORY_KINDS.join(", ")}. ` +
      `Tags use "dim:value" syntax (official dims: when, person, topic; register custom dims via defineDimensions). ` +
      `To update an existing note, call memory_read first and pass its id. Never save credentials.`,
    parameters: Type.Object({
      id: Type.Optional(Type.String({ description: "Existing stable id for updates; omit only for a new note" })),
      kind: KIND,
      title: Type.String({ maxLength: 80, description: "Human-readable title in the user's language (e.g. '舒国恒', '自研 Kestrel Agent', '沟通风格边界'). Never use raw pinyin or hyphenated English slugs." }),
      topic: Type.Optional(Type.String({ description: "Folder slug; defaults to canonical folder for kind ('self', 'people', 'settings', 'periods', 'events', 'projects', 'rules', 'knowledge'; journals require 'journal/day|week|month')" })),
      name: Type.String({ description: "Short file slug (e.g. 'current', 'shuguoheng', '2026-12-14')" }),
      description: Type.String({ maxLength: 200, description: "One-line summary (<200 chars)" }),
      content: Type.String({ maxLength: 3000, description: "Complete note body (<=2000 chars for normal notes, <=3000 for journals)" }),
      aliases: Type.Optional(Type.Array(Type.String({ maxLength: 120 }), { maxItems: 30 })),
      tags: Type.Optional(Type.Array(Type.String({ maxLength: 120 }), { maxItems: 20, description: 'Structured tags in "dim:value" format (do not duplicate when)' })),
      when: Type.Optional(Type.String({ description: "Fuzzy date when event/period occurred (required for kind='event')" })),
      defineDimensions: Type.Optional(Type.Array(Type.Object({
        name: Type.String(),
        format: DIM_FORMAT,
        description: Type.String(),
        values: Type.Optional(Type.Array(Type.String())),
        multi: Type.Optional(Type.Boolean()),
      }), { maxItems: 10 })),
    }),
    async execute(_id, params, signal) {
      const s = ctx.settings();
      try {
        const resolvedTopic = params.topic?.trim() || KIND_DIR[params.kind as MemoryKind];
        const previous = params.id ? getMemory(params.id) : getMemory(`${resolvedTopic}/${params.name}`);
        if (previous && !params.id) {
          throw new Error(`This subject already exists as ${previous.id} (${previous.locator}). Call memory_read on it first, then update using its id.`);
        }
        const { entry, created } = writeMemory(
          {
            topic: resolvedTopic,
            name: params.name,
            title: params.title,
            kind: params.kind as MemoryKind,
            description: params.description,
            content: params.content,
            aliases: params.aliases,
            tags: params.tags,
            when: params.when,
            defineDimensions: params.defineDimensions as { name: string; format: TagDimensionFormat; description: string; values?: string[]; multi?: boolean }[] | undefined,
          },
          {
            source: ctx.sessionId,
            from: params.id,
            expectedRevision: previous ? read.get(previous.id) : undefined,
            allowJournalWrite,
          },
        );
        read.set(entry.id, entry.revision);
        emit({ type: "memory_changed" });
        if (caller === "routine:governance") {
          store.recordGovernanceEvent({ memoryId: entry.id, locator: entry.locator, action: created ? "updated" : "updated", summary: `${created ? "Created" : "Updated"} during governance: ${entry.description}` });
        } else if (caller === "routine:journal" && entry.kind === "journal") {
          store.recordGovernanceEvent({ memoryId: entry.id, locator: entry.locator, action: "journal_updated", summary: entry.description });
        }
        store.recordMemoryEvent(
          "write",
          { caller, id: entry.id, locator: entry.locator, kind: entry.kind, created, contentChars: entry.content.length, tagsCount: entry.tags.length, newDimensions: params.defineDimensions?.map((d) => d.name) ?? [] },
          { sessionId: ctx.sessionId },
        );
        try { await indexMemories(s, signal); } catch {
          return { content: text(`${created ? "Saved" : "Updated"} memory ${entry.id} (${entry.locator}); vector indexing deferred.`), details: { id: entry.id, created, indexed: false } };
        }
        return { content: text(`${created ? "Saved" : "Updated"} memory ${entry.id} (${entry.locator}).`), details: { id: entry.id, created, indexed: true } };
      } catch (e: any) {
        store.recordMemoryEvent(
          "write",
          { caller, locator: `${params.topic}/${params.name}`, kind: params.kind, validationError: e?.message ?? String(e) },
          { sessionId: ctx.sessionId },
        );
        throw e;
      }
    },
  });

  const remove = defineTool({
    name: "memory_delete",
    label: "Delete memory",
    category: "meta",
    description: "Move an obsolete or merged memory note to .trash by its stable id or locator.",
    parameters: Type.Object({
      id: Type.String({ minLength: 1 }),
      mergedInto: Type.Optional(Type.String({ description: "Optional target id/locator if this note was merged into another" })),
    }),
    async execute(_id, params) {
      const m = deleteMemory(params.id, { allowJournalWrite });
      read.delete(m.id);
      emit({ type: "memory_changed" });
      if (caller === "routine:governance") {
        store.recordGovernanceEvent({
          memoryId: m.id,
          locator: m.locator,
          action: params.mergedInto ? "merged" : "deleted",
          targetId: params.mergedInto ?? null,
          summary: params.mergedInto ? `Merged into ${params.mergedInto}` : `Archived obsolete note (${m.description})`,
        });
      }
      store.recordMemoryEvent("delete", { caller, id: m.id, locator: m.locator, kind: m.kind, mergedInto: params.mergedInto }, { sessionId: ctx.sessionId });
      return { content: text(`Deleted memory ${m.id} (${m.locator}).`), details: { id: m.id } };
    },
  });

  return [...base, write, remove];
}
