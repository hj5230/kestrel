// Sorting changes rows within each section, never membership or the position of pinned sections.
import { expect, test } from "bun:test"
import type { SessionInfo } from "@shared/protocol"
import { buildTree, groupSessions } from "./session-tree"

const row = (id: string, title: string, updatedAt: number, createdAt: number, props: Partial<SessionInfo> = {}) =>
  ({ id, title, updatedAt, createdAt, cwd: "/project", ...props }) as SessionInfo

const input = [row("a", "Task 10", 30, 1), row("p", "Pinned", 20, 2, { pinned: true }), row("b", "Task 2", 10, 3)]

test("activity, creation and natural title order preserve the pinned section", () => {
  for (const [mode, expected] of [["activity", ["a", "b"]], ["created", ["b", "a"]], ["title", ["b", "a"]]] as const) {
    const groups = groupSessions(input, "project", undefined, mode)
    expect(groups.map(g => g.id)).toEqual(["pinned", "project:/project"])
    expect(groups[1].items.map(s => s.id)).toEqual([...expected])
  }
  expect(input.map(s => s.id)).toEqual(["a", "p", "b"])
})

test("title sorting never pulls a fork out of its tree", () => {
  const tree = buildTree([...input, row("x", "Z", 50, 5, { forkOf: "a" }), row("y", "A", 40, 4, { forkOf: "x" })], "title")
  expect(tree.top.map(s => s.id)).toEqual(["a", "p", "b"])
  expect(tree.children.get("a")?.map(s => s.id)).toEqual(["y", "x"])
})
