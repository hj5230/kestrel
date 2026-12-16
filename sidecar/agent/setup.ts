// What a run starts from: tools, model, thinking level, and a system prompt frozen per compaction epoch.
import fs from "node:fs";
import { toolsFor } from "./capabilities";
import type { KestrelTool, ToolContext } from "../tools/types";
import type { ChatMessage, Todo } from "../../shared/protocol";
import * as store from "../db";
import { mcpStatuses } from "../mcp";
import { st } from "../i18n";
import { resolveThinking } from "../../shared/effort";
import { resolveModel, toPiModel } from "../providers";
import { buildSystemPrompt } from "./prompt";
import type { SessionRunner } from "./session-runner";
import * as gate from "./gate";
import * as subagents from "./subagents";

export function buildTools(runner: SessionRunner, role: "chat" | "subagent" | "routine"): KestrelTool[] {
  const ctx: ToolContext = {
    sessionId: runner.id,
    cwd: () => runner.info().cwd,
    settings: () => store.getSettings(),
    readFiles: runner.readFiles,
    readMemories: runner.readMemories,
    recentMessages: () => runner.agent.state.messages as ChatMessage[],
    recallState: runner.recallState,
    callerTag: runner.routineContext?.callerTag ?? "foreground",
    allowJournalWrite: runner.routineContext?.allowJournalWrite ?? (role === "routine"),
    setTodos: (todos: Todo[]) => {
      store.updateSession(runner.id, { todos });
      runner.emitSession();
    },
    runSubagent: (req, signal, onProgress) => subagents.runSubagent(runner, req, signal, onProgress),
    ask: (req, signal) => gate.ask(runner, req, signal),
  };
  return toolsFor(role, ctx);
}

export function prepare(runner: SessionRunner) {
  const s = runner.info();
  if (!s.providerId || !s.modelId) throw new Error(st("noModel"));
  if (!fs.existsSync(s.cwd)) throw new Error(st("cwdMissing", { path: s.cwd }));
  const cfg = resolveModel(s.providerId, s.modelId);
  const model = toPiModel(cfg);
  const role: "chat" | "subagent" | "routine" = s.kind === "subagent" ? "subagent" : s.kind === "routine" ? "routine" : "chat";
  runner.agent.state.model = model;
  runner.agent.state.thinkingLevel = (cfg.reasoning ? (resolveThinking(s.thinking, cfg.efforts, cfg.effortDefault) ?? "off") : "off") as any;
  runner.agent.state.tools = buildTools(runner, role);

  const cutSeq = runner.compaction?.cutSeq ?? 0;
  // Freeze the system prompt once built for this compaction epoch so prompt cache prefixes never drift mid-conversation.
  if (!runner.frozenSystemPrompt || runner.frozenSystemPrompt.cutSeq !== cutSeq) {
    const prompt = buildSystemPrompt({
      cwd: s.cwd,
      permissionMode: s.permissionMode,
      modelName: cfg.name,
      subagent: role === "subagent",
      routine: role === "routine",
      mcpServers: role === "routine"
        ? []
        : mcpStatuses()
            .filter((m) => m.state === "connected")
            .map((m) => m.name),
    });
    runner.frozenSystemPrompt = { cutSeq, prompt };
  }
  runner.agent.state.systemPrompt = runner.frozenSystemPrompt.prompt;
}
