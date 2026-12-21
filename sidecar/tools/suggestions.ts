// Dedicated tool for the predictor child session: submits 3 ranked next-message suggestions for the user.
import { Type } from "typebox";
import { defineTool, text, type KestrelTool } from "./types";

export function normalizeSuggestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item
      .replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, "")
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned.slice(0, 240));
    if (out.length >= 3) break;
  }
  return out;
}

export function createSubmitSuggestionsTool(): KestrelTool {
  return defineTool({
    name: "submit_suggestions",
    label: "Submit suggestions",
    category: "meta",
    description:
      "Submit 3 predicted next user messages ordered from most recommended (#1) to #3. " +
      "Each item must be written in the user's voice and language, ready to send as-is without numbering or quotes.",
    parameters: Type.Object({
      suggestions: Type.Array(
        Type.String({ minLength: 1, maxLength: 240, description: "Predicted user message in the user's voice" }),
        { minItems: 1, maxItems: 3, description: "3 predicted next user messages ordered by recommendation rank" },
      ),
    }),
    async execute(_id, params) {
      const suggestions = normalizeSuggestions(params.suggestions);
      return {
        content: text(`Submitted ${suggestions.length} suggestions.`),
        details: { suggestions },
      };
    },
  });
}
