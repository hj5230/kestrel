// Provider-independent token estimates used by streaming and context accounting.
import type { AgentMessage } from "@mariozechner/pi-agent-core";

export function estimateTextTokens(s: string): number {
  let ascii = 0;
  let other = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4 + other * 0.9);
}

export function estimateMessageTokens(m: AgentMessage): number {
  const msg = m as any;
  if (msg.role === "user") {
    if (typeof msg.content === "string") return estimateTextTokens(msg.content) + 4;
    return msg.content.reduce((n: number, c: any) => n + (c.type === "text" ? estimateTextTokens(c.text) : 1200), 4);
  }
  if (msg.role === "assistant") {
    return msg.content.reduce(
      (n: number, c: any) =>
        n + (c.type === "text" ? estimateTextTokens(c.text) : c.type === "thinking" ? estimateTextTokens(c.thinking) : estimateTextTokens(JSON.stringify(c.arguments ?? {})) + 10),
      4,
    );
  }
  if (msg.role === "toolResult") {
    return msg.content.reduce((n: number, c: any) => n + (c.type === "text" ? estimateTextTokens(c.text) : 1200), 6);
  }
  return 0;
}
