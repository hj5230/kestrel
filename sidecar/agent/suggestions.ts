// Predicts the user's next 3 likely prompts after an assistant turn finishes, running inside a standard
// child SessionRunner (`profile: "predictor"`) with its own system prompt and `submit_suggestions` tool.
import type { ChatMessage } from "../../shared/protocol";
import * as store from "../db";
import { emit } from "../hub";
import { logger } from "../log";
import { createSession, defaultModel, isModelUsable } from "../sessions";
import { sideModel } from "../side-model";
import { normalizeSuggestions } from "../tools/suggestions";
import { approvals } from "./pending";
import { listQuestions } from "../db/questions";
import { runners } from "./runner";
import { SessionRunner } from "./session-runner";

const log = logger("predictor");

store.onSettingsChanged(() => {
  if (!store.isDbOpen() || store.getSettings().suggestionsBeta) return;
  for (const r of runners.values()) clearSuggestions(r);
});

function extractText(m: ChatMessage): string {
  if (m.role === "user") {
    if ((m as any).merge) return "";
    const raw = (m as any).display ?? (typeof m.content === "string" ? m.content : m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n"));
    return String(raw ?? "").trim();
  }
  if (m.role === "assistant") {
    return m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  }
  return "";
}

function buildConversationContext(messages: ChatMessage[]): string | null {
  const turns: { role: "User" | "Assistant"; text: string }[] = [];
  for (let i = messages.length - 1; i >= 0 && turns.length < 8; i--) {
    const m = messages[i];
    if (m.role !== "user" && m.role !== "assistant") continue;
    const txt = extractText(m);
    if (!txt) continue;
    turns.unshift({ role: m.role === "user" ? "User" : "Assistant", text: txt.slice(0, 1600) });
  }
  if (turns.length < 2 || turns[turns.length - 1].role !== "Assistant") return null;
  if (!turns.some((t) => t.role === "User")) return null;
  return turns.map((t) => `[${t.role}]\n${t.text}`).join("\n\n");
}

function fallbackLinesFromText(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return normalizeSuggestions(parsed);
    if (Array.isArray(parsed?.suggestions)) return normalizeSuggestions(parsed.suggestions);
  } catch {}
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("```") && !l.startsWith("#"));
  return normalizeSuggestions(lines);
}

export function clearSuggestions(runner: SessionRunner, broadcast = true) {
  if (runner.suggestionTimer) {
    clearTimeout(runner.suggestionTimer);
    runner.suggestionTimer = null;
  }
  if (runner.suggestionAbort) {
    runner.suggestionAbort.abort();
    runner.suggestionAbort = null;
  }
  if (runner.suggestions.length > 0) {
    runner.suggestions = [];
    if (broadcast) emit({ type: "suggestions_updated", sessionId: runner.id, suggestions: [] });
  }
}

export function scheduleSuggestions(runner: SessionRunner, delayMs = 25) {
  clearSuggestions(runner, false);
  if (process.env.NODE_ENV === "test" && !(runner as any).enableAutoSuggestionsInTest) return;
  const settings = store.getSettings();
  if (!settings.suggestionsBeta || settings.suggestionModel === "off") return;
  if (runner.agent.streamFn !== runner.defaultStreamFn && !(runner as any).customPredictorStreamFn) return;
  runner.suggestionTimer = setTimeout(() => {
    runner.suggestionTimer = null;
    void generateSuggestions(runner);
  }, delayMs);
  runner.suggestionTimer.unref?.();
}

export async function generateSuggestions(runner: SessionRunner): Promise<string[]> {
  if (!store.isDbOpen() || runner.busy || runner.stopRequested || runner.queued.length > 0) return [];
  const settings = store.getSettings();
  if (!settings.suggestionsBeta || settings.suggestionModel === "off") return [];
  if (runner.agent.streamFn !== runner.defaultStreamFn && !(runner as any).customPredictorStreamFn) return [];

  let parent = null;
  try {
    parent = store.getSession(runner.id);
  } catch {
    return [];
  }
  if (!parent || parent.kind !== "main") return [];
  if ([...approvals.values()].some((a) => a.request.sessionId === runner.id)) return [];
  if (listQuestions(runner.id).length > 0) return [];

  const transcript = buildConversationContext(runner.agent.state.messages as ChatMessage[]);
  if (!transcript) return [];

  let modelRef: { providerId: string; modelId: string };
  let efforts: string[] | null | undefined;
  try {
    const picked = sideModel(settings.suggestionModel, parent);
    modelRef = { providerId: picked.providerId, modelId: picked.modelId };
    efforts = picked.config.efforts;
  } catch {
    const def = defaultModel();
    if (!def.providerId || !def.modelId || !isModelUsable(def.providerId, def.modelId)) return [];
    modelRef = def;
  }
  if (!isModelUsable(modelRef.providerId, modelRef.modelId)) return [];

  const ac = new AbortController();
  runner.suggestionAbort = ac;
  const lowEffort = efforts?.includes("none") ? "none" : (efforts?.[0] as any) ?? "off";

  let childId: string | null = null;
  try {
    const childInfo = createSession({
      kind: "subagent",
      parentId: runner.id,
      title: "Predict next reply",
      cwd: parent.cwd,
      providerId: modelRef.providerId,
      modelId: modelRef.modelId,
      thinking: lowEffort,
      permissionMode: "bypass",
    });
    childId = childInfo.id;
    const child = new SessionRunner(childInfo, runner);
    child.routineContext = { callerTag: "predictor", allowJournalWrite: false, unattended: true, profile: "predictor" };
    // Inherit custom streamFn in unit tests when parent uses an injected mock streamFn.
    if ((runner as any).customPredictorStreamFn) child.agent.streamFn = (runner as any).customPredictorStreamFn;
    runners.set(childInfo.id, child);

    const onAbort = () => child.abort();
    ac.signal.addEventListener("abort", onAbort, { once: true });
    try {
      await child.sendAndWait(
        `Based on the recent conversation below, predict the 3 most likely next messages the user will send, ordered from most recommended (#1) to #3, and call \`submit_suggestions\`.\n\n${transcript}`,
      );
    } finally {
      ac.signal.removeEventListener("abort", onAbort);
    }

    if (ac.signal.aborted || !store.isDbOpen() || runner.busy || runner.queued.length > 0) return [];

    let suggestions: string[] = [];
    for (const m of child.agent.state.messages as any[]) {
      if (m?.role === "toolResult" && m.toolName === "submit_suggestions" && Array.isArray(m.details?.suggestions)) {
        suggestions = normalizeSuggestions(m.details.suggestions);
      }
    }
    if (!suggestions.length) {
      const last = child.agent.state.messages[child.agent.state.messages.length - 1] as ChatMessage | undefined;
      if (last?.role === "assistant") suggestions = fallbackLinesFromText(extractText(last));
    }

    if (suggestions.length && !ac.signal.aborted && !runner.busy && runner.queued.length === 0) {
      runner.suggestions = suggestions;
      emit({ type: "suggestions_updated", sessionId: runner.id, suggestions });
    }
    return suggestions;
  } catch (e) {
    if (!ac.signal.aborted && store.isDbOpen()) log.debug("prediction skipped", { sessionId: runner.id, error: e });
    return [];
  } finally {
    if (childId) {
      runners.delete(childId);
      if (store.isDbOpen()) {
        try {
          store.deleteSession(childId);
        } catch {}
      }
    }
    if (runner.suggestionAbort === ac) runner.suggestionAbort = null;
  }
}
