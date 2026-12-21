// Configuration is an ordered allowlist: membership controls discovery, never permission to execute.
// One-shot model tasks do not use this registry or receive any tool, skill or MCP schemas.
import { mcpTools } from "../mcp";
import { discoverSkills } from "../skills";
import { createBashOutputTool, createBashTool, createKillShellTool } from "../tools/bash";
import { createAskUserTool } from "../tools/ask";
import { withEmptyArgsHint } from "../tools/empty-args";
import { createEditTool, createGlobTool, createGrepTool, createLsTool, createReadTool, createWriteTool } from "../tools/fs-tools";
import { memoryTools } from "../tools/memory";
import { createReadSessionTool, createSearchSessionsTool, createSkillTool, createTaskTool, createTodoTool } from "../tools/meta";
import { createRenderVisualTool } from "../tools/visual";
import { createScheduleTool } from "../tools/schedule";
import { createSubmitSuggestionsTool } from "../tools/suggestions";
import { browserTools } from "../tools/browser";
import { computerTools } from "../tools/computer";
import type { KestrelTool, ToolContext } from "../tools/types";
import { createWebFetchTool, createWebSearchTool } from "../tools/web";

type Factory = (ctx: ToolContext) => KestrelTool;
const builtin: Factory[] = [createReadTool, createWriteTool, createEditTool, createLsTool, createGlobTool,
  createGrepTool, createBashTool, createBashOutputTool, createKillShellTool, createWebFetchTool,
  createSearchSessionsTool, createReadSessionTool];
const profiles = {
  chat: { builtin: [...builtin, createTodoTool, createAskUserTool, createScheduleTool], readOnlyMemory: false, includeRecall: true },
  subagent: { builtin, readOnlyMemory: true, includeRecall: false },
  routine: { builtin: [createSearchSessionsTool, createReadSessionTool], readOnlyMemory: false, includeRecall: false },
  scheduled: { builtin: [...builtin, createTodoTool], readOnlyMemory: false, includeRecall: true },
  predictor: { builtin: [createSubmitSuggestionsTool], readOnlyMemory: true, includeRecall: false },
};

export function toolsFor(role: keyof typeof profiles, ctx: ToolContext): KestrelTool[] {
  const profile = profiles[role];
  const settings = ctx.settings();
  const tools = profile.builtin.map(make => make(ctx));
  if (role === "predictor") return tools.map(withEmptyArgsHint);
  if (role === "routine") {
    if (settings.memoryEnabled) tools.push(...memoryTools(ctx, { readOnly: false, includeRecall: false }));
    return tools.map(withEmptyArgsHint);
  }
  if (role === "chat" && settings.subagentsBeta) tools.push(createTaskTool(ctx));
  if ((role === "chat" || role === "scheduled") && settings.visualBeta) tools.push(createRenderVisualTool());
  if ((role === "chat" || role === "scheduled") && settings.browserBeta) tools.push(...browserTools(ctx));
  if ((role === "chat" || role === "scheduled") && settings.computerBeta) tools.push(...computerTools(ctx));
  if (settings.tavilyApiKey.trim()) tools.push(createWebSearchTool(ctx));
  if (discoverSkills(ctx.cwd()).length) tools.push(createSkillTool(ctx));
  if (settings.memoryEnabled) tools.push(...memoryTools(ctx, { readOnly: profile.readOnlyMemory, includeRecall: profile.includeRecall }));
  return [...tools, ...mcpTools()].map(withEmptyArgsHint);
}
