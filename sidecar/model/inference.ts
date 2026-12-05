// The SDK boundary. One-shot tasks never receive tools. For conversations the loop owns execution,
// so the streaming adapter supplies schemas but no execute functions. Both paths resolve the same provider.
import { generateText, streamText, type LanguageModel } from "ai";
import { languageModel } from "../providers";
import type { AppSettings } from "../../shared/protocol";
import { sideModel } from "../side-model";

export interface ModelRef { providerId: string; modelId: string }
type Policy = { maxRetries: number; timeoutMs?: number; maxOutputTokens?: number; temperature?: number };
const policies = {
  title: { maxRetries: 1, timeoutMs: 30000 },
  compaction: { maxRetries: 2 },
  merge: { maxRetries: 2 },
  memory: { maxRetries: 0, timeoutMs: 90000, maxOutputTokens: 10000 },
  reviewQuick: { maxRetries: 1, timeoutMs: 25000, maxOutputTokens: 64, temperature: 0 },
  reviewDetailed: { maxRetries: 1, timeoutMs: 60000, maxOutputTokens: 1200, temperature: 0 },
  probe: { maxRetries: 0, timeoutMs: 60000 },
} satisfies Record<string, Policy>;
export type TextTask = keyof typeof policies;
const modelPreference = { title: "titleModel", compaction: "compactModel", merge: "compactModel" } as const;
export function selectTaskModel(task: keyof typeof modelPreference, session: ModelRef, settings: AppSettings) {
  return sideModel(settings[modelPreference[task]], session);
}
export const resolveInferenceModel = ({ providerId, modelId }: ModelRef) => languageModel(providerId, modelId);

export function complete(task: TextTask, target: ModelRef | { model: LanguageModel }, prompt: string, system?: string, signal?: AbortSignal) {
  const { timeoutMs, ...options }: Policy = policies[task];
  const timeout = timeoutMs && AbortSignal.timeout(timeoutMs);
  const abortSignal = timeout ? signal ? AbortSignal.any([signal, timeout]) : timeout : signal;
  return generateText({ ...requestOptions(target, options.maxRetries, abortSignal), ...options, prompt, system });
}

type Target = ModelRef | { model: LanguageModel };
function requestOptions(target: Target, maxRetries: number, abortSignal?: AbortSignal) {
  return { model: "model" in target ? target.model : resolveInferenceModel(target), maxRetries, abortSignal };
}

/** Streaming needs tool schemas, messages and provider hints, but shares the request policy with text tasks. */
export function streamConversation(options: Parameters<typeof streamText>[0]) {
  return streamText({ ...options, ...requestOptions({ model: options.model }, options.maxRetries ?? 2, options.abortSignal) });
}
