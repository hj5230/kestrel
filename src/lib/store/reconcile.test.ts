import { describe, expect, test } from "bun:test"
import type { SessionDetail, SessionInfo } from "@shared/protocol"
import { paceOf, setPace, startPace } from "../pacing"
import { route, sessions, syncSessionsList, unseen, upsertSession } from "../store"
import { deriveMissedUnseen, reconcilePacesAfterSnapshot, replayAfterSnapshot } from "./reconcile"

function mkSession(id: string, status: SessionInfo["status"], extra: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id,
    title: id,
    cwd: "/tmp",
    providerId: "p",
    modelId: "m",
    thinking: "off",
    permissionMode: "auto",
    pinned: false,
    archived: false,
    kind: "main",
    parentId: null,
    createdAt: 1,
    updatedAt: 1,
    status,
    todos: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0 },
    lastError: null,
    messageCount: 1,
    forkOf: null,
    forkSeq: null,
    mergedInto: null,
    ...extra,
  }
}

describe("reconnect reconciler helpers", () => {
  test("derives unseen badges for non-active sessions that finished while disconnected", () => {
    const prev = [
      mkSession("active", "running"),
      mkSession("bg-done", "running"),
      mkSession("bg-err", "waiting"),
      mkSession("still-running", "running"),
      mkSession("already-idle", "idle"),
    ]
    const next = [
      mkSession("active", "idle"),
      mkSession("bg-done", "idle"),
      mkSession("bg-err", "error"),
      mkSession("still-running", "running"),
      mkSession("already-idle", "idle"),
    ]
    expect(deriveMissedUnseen(prev, next, "active")).toEqual(["bg-done", "bg-err"])
  })

  test("clears stale pacing for stored messages and fast-forwards active stream pace", () => {
    setPace("1000:0", { shown: 12, rate: 60 })
    setPace("2000:0", startPace())
    const detail: SessionDetail = {
      session: mkSession("s1", "running"),
      messages: [
        {
          seq: 1,
          message: {
            role: "assistant",
            content: [{ type: "text", text: "finished while offline" }],
            timestamp: 1000,
          } as any,
        },
      ],
      compactions: [],
      approvals: [],
      questions: [],
      streaming: {
        role: "assistant",
        content: [{ type: "text", text: "currently streaming chunk" }],
        timestamp: 2000,
      } as any,
      phase: null,
      runningTools: {},
      queued: [],
      compacting: false,
      eventSeq: 42,
    }
    reconcilePacesAfterSnapshot(detail)
    expect(paceOf("1000:0")).toBeUndefined()
    expect(paceOf("2000:0")?.shown).toBe("currently streaming chunk".length)
  })

  test("replayAfterSnapshot discards events at or before snapshotSeq and replays newer ones in order", () => {
    const applied: number[] = []
    replayAfterSnapshot(
      [
        { type: "memory_changed", _seq: 39 },
        { type: "memory_changed", _seq: 42 },
        { type: "models_updated", _seq: 43 },
        { type: "settings_changed" },
        { type: "models_updated", _seq: 45 },
      ],
      42,
      (ev) => applied.push(ev._seq ?? -1),
    )
    expect(applied).toEqual([43, -1, 45])
  })

  test("cross-device unread sync clears unseen when read on another device and auto-clears the currently open session", () => {
    route.value = { name: "chat", sessionId: "here" }
    // Background session "elsewhere" finished unread; active session "here" also finished right in front of the user.
    syncSessionsList([
      mkSession("here", "idle", { unread: true }),
      mkSession("elsewhere", "idle", { unread: true }),
    ])
    expect(unseen.value.has("here")).toBe(false)
    expect(sessions.value.find((s) => s.id === "here")?.unread).toBe(false)
    expect(unseen.value.has("elsewhere")).toBe(true)

    // Another device views "elsewhere" -> server broadcasts session_updated with unread: false
    upsertSession(mkSession("elsewhere", "idle", { unread: false }))
    expect(unseen.value.has("elsewhere")).toBe(false)
    route.value = { name: "home" }
  })
})
