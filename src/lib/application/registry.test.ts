// UI operations carry typed outcomes and publish only lifecycle metadata, never their payloads.
import { expect, test } from "bun:test"
import { createRegistry, AppEvent, type OperationEvent } from "./registry"
import { createBus } from "./bus"

test("invoke returns the handler result and correlates lifecycle events without copying input", async () => {
  const seen: OperationEvent[] = []
  const { Events, invoke } = createRegistry({ save: async (input: string) => input.length }, { count: () => 4 }, e => seen.push(e))
  expect(Events.save).toBeInstanceOf(AppEvent)
  expect(await invoke(Events.save, "private draft")).toBe(13)
  expect(invoke(Events.count)).toBe(4)
  expect(seen.map(e => [e.id, e.kind, e.name, e.phase])).toEqual([
    [1, "command", "save", "started"], [1, "command", "save", "succeeded"],
    [2, "query", "count", "started"], [2, "query", "count", "succeeded"],
  ])
  expect(JSON.stringify(seen)).not.toContain("private draft")
})

test("a failed operation is not swallowed or replayed, even if an observer throws", async () => {
  let attempts = 0
  const seen: string[] = []
  const fail = new Error("failed")
  const { Events, invoke } = createRegistry({ save: async () => { attempts++; throw fail } }, {}, e => {
    seen.push(e.phase)
    throw new Error("observer failed")
  })
  await expect(invoke(Events.save)).rejects.toBe(fail)
  expect(attempts).toBe(1)
  expect(seen).toEqual(["started", "failed"])
})

test("rejects duplicate registration and a descriptor from another registry", () => {
  expect(() => createRegistry({ same: () => 1 }, { same: () => 2 })).toThrow("Duplicate")
  const first = createRegistry({ same: () => 1 }, {})
  const other = createRegistry({ same: () => 2 }, {})
  expect(() => first.invoke(other.Events.same)).toThrow("Unregistered")
})

test("a subscriber can unsubscribe and another subscriber's failure does not interrupt delivery", () => {
  const values: number[] = []
  const bus = createBus<{ changed: number }>(() => { throw new Error("diagnostics failed") })
  bus.subscribe("changed", () => { throw new Error("listener failed") })
  const off = bus.subscribe("changed", n => values.push(n))
  bus.publish("changed", 3)
  off()
  bus.publish("changed", 4)
  expect(values).toEqual([3])
})
