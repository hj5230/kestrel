// Stopped turns keep their visible output without generating empty reply actions or duplicate markers.
import { expect, test } from "bun:test"
import type { AssistantMsg, ChatMessage, TranscriptView } from "@shared/protocol"
import type { DetailState } from "@/lib/application/state"
import { buildItems, isDisplayRow, toRows } from "./transcript-rows"

const views: TranscriptView[] = ["compact", "detailed", "verbose", "answer"]
const prompt: ChatMessage = { role: "user", content: "Continue", timestamp: 1 }

function assistant(content: AssistantMsg["content"] = [], stopReason: AssistantMsg["stopReason"] = "aborted"): AssistantMsg {
  return {
    role: "assistant", content, stopReason, provider: "test", model: "test", timestamp: 2,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  }
}

function rows(messages: ChatMessage[], view: TranscriptView) {
  return toRows(buildItems({
    messages: messages.map((message, seq) => ({ message, seq })), compactions: [], streaming: null,
  } as DetailState), view)
}

test("empty and whitespace-only stops leave only the prompt visible", () => {
  for (const view of views) {
    for (const reply of [assistant(), assistant([{ type: "text", text: "  " }, { type: "thinking", thinking: "\n" }])]) {
      expect(rows([prompt, reply], view).filter(isDisplayRow).map((row) => row.k)).toEqual(["user"])
    }
  }
})

test("a partial stop preserves reply text, actions, thinking, and tools in order", () => {
  const thinking = { type: "thinking", thinking: "Working on it" } as const
  const tool = { type: "toolCall", name: "read", id: "tool-1", arguments: { path: "notes.txt" } } as const
  const reply = assistant([{ type: "text", text: "Partial reply" }, thinking, tool])
  for (const view of views) {
    const rendered = rows([prompt, reply, assistant()], view)
    expect(rendered[1]).toMatchObject({ k: "text", text: "Partial reply", meta: { msg: reply } })
    expect(rendered.flatMap((row) => row.k === "group" ? row.steps.map((step) => step.block) : [])).toEqual([thinking, tool])
    expect(rendered.filter(isDisplayRow).at(-1)?.k).toBe("group")
    expect(rendered.filter((row) => row.k === "aborted")).toHaveLength(1)
    expect(rendered.some((row) => row.k === "meta")).toBe(false)
  }
})

test("separate stopped turns each keep their marker and errors aren't stops", () => {
  const error = { ...assistant([{ type: "text", text: "Before the failure" }], "error"), errorMessage: "Provider unavailable" }
  const rendered = rows([prompt, assistant(), assistant(), prompt, assistant(), prompt, error], "compact")
  expect(rendered.map((row) => row.k)).toEqual(["user", "aborted", "user", "aborted", "user", "text"])
  expect(rendered.at(-1)).toMatchObject({ k: "text", meta: { msg: error } })
})

test("render_visual stays visible inline across all transcript views", () => {
  const vis = { type: "toolCall", name: "render_visual", id: "vis-1", arguments: { title: "Chart", html: "<div/>" } } as const
  const reply = assistant([vis, { type: "text", text: "Key takeaways" }], "stop")
  for (const view of views) {
    const rendered = rows([prompt, reply], view)
    expect(rendered.map((r) => r.k)).toEqual(["user", "visual", "text"])
  }
})

test("unfinished tool-loop turns still expose turn meta and actions on their final row", () => {
  const tool1 = { type: "toolCall", name: "bash", id: "t1", arguments: { command: "ls" } } as const
  const tool2 = { type: "toolCall", name: "read", id: "t2", arguments: { path: "a.txt" } } as const
  const step1 = assistant([{ type: "text", text: "Working hypothesis" }, tool1], "toolUse")
  const res1: ChatMessage = { role: "toolResult", toolCallId: "t1", toolName: "bash", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 3 }
  const step2 = assistant([tool2], "toolUse")
  const res2: ChatMessage = { role: "toolResult", toolCallId: "t2", toolName: "read", content: [{ type: "text", text: "hi" }], isError: false, timestamp: 4 }
  const nextPrompt: ChatMessage = { role: "user", content: "Steer here", timestamp: 5 }

  for (const view of ["compact", "detailed", "verbose"] as TranscriptView[]) {
    const rendered = rows([prompt, step1, res1, step2, res2, assistant([], "aborted"), nextPrompt], view)
    const beforeNext = rendered.filter(isDisplayRow)
    const nextIdx = beforeNext.findIndex((r) => r.k === "user" && r.stored.seq === 6)
    const lastOfTurn = beforeNext[nextIdx - 1]
    expect(lastOfTurn?.k).toBe("group")
    expect((lastOfTurn as any)?.meta).toMatchObject({
      seq: 5,
      copyText: "Working hypothesis",
      turn: { calls: 3, tools: 2 },
    })
  }
})

test("active running turn does not attach premature fallback meta while still executing", () => {
  const tool = { type: "toolCall", name: "bash", id: "t1", arguments: { command: "ls" } } as const
  const runningState = {
    session: { status: "running" },
    messages: [prompt, assistant([tool], "toolUse")].map((message, seq) => ({ message, seq })),
    compactions: [],
    streaming: null,
  } as unknown as DetailState
  const rendered = toRows(buildItems(runningState), "compact")
  expect((rendered.at(-1) as any)?.meta).toBeUndefined()
})
