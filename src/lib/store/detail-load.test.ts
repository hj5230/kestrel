import { describe, expect, test } from "bun:test"
import type { SessionDetail, SessionInfo, StoredMessage } from "@shared/protocol"
import type { DetailState } from "../store"
import { mergeDetail } from "./detail-load"
import { appendStoredMessage } from "./events"

const session = { id: "s", title: "s", status: "idle" } as SessionInfo
const msg = (seq: number, text = `m${seq}`): StoredMessage => ({ seq, message: { role: "user", content: text, timestamp: 1000 + seq } })
const detail = (messages: StoredMessage[], extra: Partial<SessionDetail> = {}): SessionDetail => ({
  session, messages, compactions: [], approvals: [], questions: [], streaming: null, phase: null, runningTools: {}, queued: [], ...extra,
})
const state = (messages: StoredMessage[], extra: Partial<DetailState> = {}): DetailState => ({ ...detail(messages), compacting: false, ...extra })
const seqs = (d: DetailState) => d.messages.map((m) => m.seq)

describe("mergeDetail", () => {
  test("a delta is appended to the copy it was asked against", () => {
    const cur = state([msg(0), msg(1), msg(2)])
    const next = mergeDetail(cur, detail([msg(3), msg(4)], { window: { delta: true, hasOlder: false } }), { since: { seq: 2, timestamp: 1002 } }, new Set([0, 1, 2]))
    expect(seqs(next)).toEqual([0, 1, 2, 3, 4])
  })

  test("a partial copy stays partial after a delta, so older pages keep loading", () => {
    const cur = state([msg(50), msg(51)], { hasOlder: true })
    const next = mergeDetail(cur, detail([msg(52)], { window: { delta: true, hasOlder: false } }), { since: { seq: 51, timestamp: 1051 } }, new Set([50, 51]))
    expect(next.hasOlder).toBe(true)
    expect(seqs(next)).toEqual([50, 51, 52])
  })

  test("a fresh page replaces an outdated copy, dropping messages of the old history", () => {
    // The copy had 0..5; the Mac's history was cut at 3 and now holds 0..3 (3 is a new message).
    const cur = state([0, 1, 2, 3, 4, 5].map((s) => msg(s, "old")))
    const next = mergeDetail(cur, detail([msg(0), msg(1), msg(2), msg(3, "new")], { window: { hasOlder: false } }), { tail: 120, since: { seq: 5, timestamp: 1005 } }, new Set([0, 1, 2, 3, 4, 5]))
    expect(seqs(next)).toEqual([0, 1, 2, 3])
    expect((next.messages[3].message as any).content).toBe("new")
  })

  test("messages that arrived by event while the request was out are kept, and an unsent prompt stays last", () => {
    const pending = { seq: -1, message: { role: "user", content: "sending", timestamp: 9 } } as StoredMessage
    const cur = state([msg(0), msg(1), msg(2), pending])
    const next = mergeDetail(cur, detail([msg(0), msg(1)]), undefined, new Set([0, 1]))
    expect(seqs(next)).toEqual([0, 1, 2, -1])
  })

  test("the whole transcript (desktop) carries no window and nothing older", () => {
    const next = mergeDetail(null, detail([msg(0), msg(1)], { compacting: true }), undefined, new Set())
    expect(next.hasOlder).toBe(false)
    expect(next.compacting).toBe(true)
    expect("window" in next).toBe(false)
  })

  test("an optimistic prompt keeps running/preparing state until the server stores it, then disappears without duplication", () => {
    const pending = { seq: -1, message: { role: "user", content: "hello", timestamp: 2000 } } as StoredMessage
    const cur = state([msg(0), pending], { session: { ...session, status: "running" }, phase: "preparing" })

    // Server snapshot arrives before chat.send reached the Mac: keep pending bubble & running state without flicker.
    const whileSending = mergeDetail(cur, detail([msg(0)]), undefined, new Set([0, -1]))
    expect(seqs(whileSending)).toEqual([0, -1])
    expect(whileSending.session.status).toBe("running")
    expect(whileSending.phase).toBe("preparing")

    // Reconnected snapshot arrives after chat.send stored seq=1 on the Mac: drop -1 so the user prompt never shows twice.
    const afterStored = mergeDetail(cur, detail([msg(0), msg(1, "hello")]), undefined, new Set([0, -1]))
    expect(seqs(afterStored)).toEqual([0, 1])
  })
})

describe("appendStoredMessage", () => {
  test("replaces an optimistic negative-seq user prompt when message_appended arrives", () => {
    const pending = { seq: -1, message: { role: "user", content: "hi", timestamp: 1 } } as StoredMessage
    const after = appendStoredMessage([msg(0), pending], msg(1, "hi"))
    expect(after.map((m) => m.seq)).toEqual([0, 1])
  })

  test("ignores duplicate seqs and preserves optimistic prompt when a non-user message arrives", () => {
    const pending = { seq: -1, message: { role: "user", content: "hi", timestamp: 1 } } as StoredMessage
    const tool = { seq: 1, message: { role: "toolResult", toolCallId: "t1", toolName: "bash", content: [], isError: false, timestamp: 2 } } as StoredMessage
    const withTool = appendStoredMessage([msg(0), pending], tool)
    expect(withTool.map((m) => m.seq)).toEqual([0, -1, 1])
    expect(appendStoredMessage(withTool, tool)).toBe(withTool)
  })
})
