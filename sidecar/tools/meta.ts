import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import type { ChatMessage, Todo } from "../../shared/protocol";
import * as store from "../db";
import { appInfo } from "../app-info";
import { collapseHome } from "../env";
import { freshHistory, isHistoryKey, readHistory } from "../history";
import { searchSessionsHybrid } from "../history/semantic";
import { findSkill } from "../skills";
import { text, defineTool, type KestrelTool, type ToolContext } from "./types";

export function createTodoTool(ctx: ToolContext): KestrelTool {
  return defineTool({
    name: "todo_write",
    label: "Update plan",
    category: "meta",
    description:
      "Create or update the task plan shown to the user. Use it for multi-step tasks (3+ steps): pass the complete list every time. " +
      "Keep exactly one item in_progress while working, and mark items completed as soon as they are done.",
    parameters: Type.Object({
      todos: Type.Array(
        Type.Object({
          content: Type.String({ description: "Imperative description, e.g. 'Run tests'" }),
          status: Type.Union([Type.Literal("pending"), Type.Literal("in_progress"), Type.Literal("completed")]),
          activeForm: Type.Optional(Type.String({ description: "Present continuous form, e.g. 'Running tests'" })),
        }),
      ),
    }),
    async execute(_id, params) {
      const todos = params.todos as Todo[];
      ctx.setTodos(todos);
      const done = todos.filter((t) => t.status === "completed").length;
      return { content: text(`Plan updated (${done}/${todos.length} completed).`), details: { todos } };
    },
  });
}

export function createTaskTool(ctx: ToolContext): KestrelTool {
  return defineTool({
    name: "task",
    label: "Subagent",
    category: "meta",
    description:
      "Launch a subagent with its own fresh context to handle a self-contained task (broad codebase searches, research, " +
      "multi-file investigation) and return a concise report. The subagent has the same tools except task. " +
      "Write a complete brief: it cannot see this conversation. Launch several in parallel for independent questions.",
    parameters: Type.Object({
      description: Type.String({ description: "Short (3-6 word) task title" }),
      prompt: Type.String({ description: "Full self-contained instructions and what to report back" }),
    }),
    async execute(_id, params, signal, onUpdate) {
      let last: any = {};
      const report = await ctx.runSubagent({ description: params.description, prompt: params.prompt }, signal, (details) => {
        last = details;
        onUpdate?.({ content: [], details });
      });
      return { content: text(report), details: { ...last, status: "done", description: params.description } };
    },
  });
}

function renderTranscript(messages: ChatMessage[], maxChars: number): string {
  const parts: string[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const t = typeof m.content === "string" ? m.content : m.content.map((c) => (c.type === "text" ? c.text : "[image]")).join("\n");
      parts.push(`## User\n${t}`);
    } else if (m.role === "assistant") {
      const segs: string[] = [];
      for (const c of m.content) {
        if (c.type === "text" && c.text.trim()) segs.push(c.text);
        else if (c.type === "toolCall") segs.push(`[tool ${c.name}: ${JSON.stringify(c.arguments).slice(0, 300)}]`);
      }
      if (segs.length) parts.push(`## Assistant\n${segs.join("\n")}`);
    } else if (m.role === "toolResult") {
      const t = m.content.map((c) => (c.type === "text" ? c.text : "[image]")).join("\n");
      parts.push(`[result ${m.toolName}${m.isError ? " (error)" : ""}: ${t.slice(0, 400)}]`);
    }
  }
  let out = parts.join("\n\n");
  if (out.length > maxChars) out = out.slice(0, maxChars) + `\n\n[Truncated; ${out.length - maxChars} more characters]`;
  return out;
}

const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
const SOURCE_NAMES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", cursor: "Cursor" };

export function createSearchSessionsTool(ctx: ToolContext): KestrelTool {
  return defineTool({
    name: "search_sessions",
    label: "Search sessions",
    category: "read",
    description:
      "Multi-channel search (FTS5 full-text + dense semantic scene vectors + rerank) across past conversations in Kestrel and other agent apps on this Mac " +
      "(Claude Code, Codex, Cursor). Use when referring to earlier discussions or scenes ('earlier we…', 'that conversation last month'). " +
      "Returns session ids, scores, and surrounding turn snippets; then use read_session to read full context.",
    parameters: Type.Object({
      query: Type.String({ description: "Natural-language query or keywords (CJK supported)" }),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
      source: Type.Optional(Type.String({ description: "all (default), kestrel, claude-code, codex or cursor" })),
      project: Type.Optional(Type.String({ description: "Only other-app sessions whose working folder contains this text" })),
    }),
    async execute(_id, params, signal) {
      const t0 = performance.now();
      const limit = params.limit ?? 15;
      const source = params.source ?? "all";
      let dataDir = path.dirname(store.dbPath || "/tmp/kestrel");
      try { dataDir = appInfo().dataDir; } catch {}
      const res = await searchSessionsHybrid({
        settings: ctx.settings?.() ?? store.getSettings(),
        dataDir,
        query: params.query,
        limit,
        source,
        project: params.project,
        excludeSessionId: ctx.sessionId,
        signal,
      });
      const ms = Math.round(performance.now() - t0);
      store.recordMemoryEvent(
        "session_search",
        {
          query: params.query.slice(0, 200),
          source,
          channelHits: { fts: res.ftsCount, dense: res.denseCount },
          returnedCount: res.hits.length,
          topScores: res.hits.slice(0, 5).map((h) => Number(h.score.toFixed(3))),
          fallbackUsed: res.fallbackUsed,
        },
        { sessionId: ctx.sessionId, durationMs: ms },
      );
      const note = res.incompleteExternal ? "\n\n(Other apps' sessions are still being indexed; results may be incomplete.)" : "";
      if (!res.hits.length) return { content: text("No matching sessions." + note), details: { hits: [] } };
      const lines = res.hits.map((h) => {
        const tag = h.source === "kestrel" ? "" : `[${SOURCE_NAMES[h.source] ?? h.source}] `;
        const where = h.cwd ? `, ${collapseHome(h.cwd)}` : "";
        return `- ${tag}session ${h.sessionId} "${h.title}" (${stamp(h.updatedAt)}${where}, seq#${h.seq}, score=${h.score.toFixed(2)}, via=${h.via})\n  ${h.snippet.replace(/\n/g, "\n  ")}`;
      });
      return { content: text(lines.join("\n") + note), details: { hits: res.hits } };
    },
  });
}

export function createReadSessionTool(ctx?: ToolContext): KestrelTool {
  return defineTool({
    name: "read_session",
    label: "Read session",
    category: "read",
    description:
      "Read the transcript of a past session by id (from search_sessions), including sessions from other apps such as 'claude-code:<id>'. " +
      "Use from_seq to read later parts of long sessions.",
    parameters: Type.Object({
      session_id: Type.String(),
      from_seq: Type.Optional(Type.Integer({ minimum: 0 })),
      max_chars: Type.Optional(Type.Integer({ minimum: 2000, maximum: 100000 })),
    }),
    async execute(_id, params) {
      const sidKey = `session:${params.session_id}`;
      if (ctx?.recallState) {
        ctx.recallState.opened.add(sidKey);
        const exp = ctx.recallState.exposed.get(sidKey);
        if (exp) {
          store.recordMemoryEvent(
            "read",
            { ids: [sidKey], attribution: [{ id: sidKey, locator: sidKey, source: "recall", recallChannel: exp.channel, lagMs: Math.max(0, Date.now() - exp.at) }] },
            { sessionId: ctx.sessionId },
          );
        }
      }
      if (isHistoryKey(params.session_id)) {
        await freshHistory();
        return { content: text(readHistory(params.session_id, params.from_seq ?? 0, params.max_chars ?? 30000)), details: { sessionId: params.session_id } };
      }
      const s = store.getSession(params.session_id);
      if (!s) throw new Error(`Session ${params.session_id} not found`);
      const msgs = store.loadMessages(s.id).filter((m) => m.seq >= (params.from_seq ?? 0));
      const header = `# ${s.title || "untitled"}\ncwd: ${s.cwd}\nupdated: ${new Date(s.updatedAt).toISOString().slice(0, 16).replace("T", " ")}\nmessages: ${msgs.length}\n\n`;
      const compactions = store.listCompactions(s.id);
      const summary = compactions.length && !params.from_seq ? `[Earlier summary]\n${compactions[compactions.length - 1].summary}\n\n` : "";
      return {
        content: text(header + summary + renderTranscript(msgs.map((m) => m.message), params.max_chars ?? 30000)),
        details: { sessionId: s.id },
      };
    },
  });
}

export function createSkillTool(ctx: ToolContext): KestrelTool {
  return defineTool({
    name: "skill",
    label: "Load skill",
    category: "read",
    description:
      "Load a skill's full instructions by name (see the available skills list in the system prompt). " +
      "Call this before doing a task that matches a skill's description, then follow the instructions it returns.",
    parameters: Type.Object({ name: Type.String({ description: "Skill name" }) }),
    async execute(_id, params) {
      const skill = findSkill(ctx.cwd(), params.name);
      if (!skill) throw new Error(`Unknown skill "${params.name}"`);
      const body = fs.readFileSync(skill.path, "utf8");
      const dir = path.dirname(skill.path);
      let files: string[] = [];
      try {
        files = fs.readdirSync(dir).filter((f) => f !== "SKILL.md").slice(0, 50);
      } catch {}
      const listing = files.length ? `\n\nOther files in the skill directory (read them when the instructions reference them):\n${files.map((f) => `- ${path.join(dir, f)}`).join("\n")}` : "";
      return {
        content: text(`Skill directory: ${dir}\n\n${body}${listing}`),
        details: { name: skill.name, path: skill.path },
      };
    },
  });
}
