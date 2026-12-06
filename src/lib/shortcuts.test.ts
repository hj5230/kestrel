// The shortcut table: user keys override defaults, menus get accelerators, and key presses map to actions.
import { expect, test } from "bun:test"
import { accelerator, bindable, keysFor, SHORTCUTS } from "./shortcuts"

test("every action has a unique default", () => {
  const keys = SHORTCUTS.map((s) => s.keys)
  expect(new Set(keys).size).toBe(keys.length)
  expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length)
})

test("a user's keys win, an empty string turns a shortcut off, unknown actions have none", () => {
  expect(keysFor("search", null)).toBe("Mod+K")
  expect(keysFor("search", { shortcuts: { search: "Mod+P" } })).toBe("Mod+P")
  expect(keysFor("search", { shortcuts: { search: "" } })).toBe("")
  expect(keysFor("nope", null)).toBe("")
})

test("menu accelerators and the modifier rule", () => {
  expect(accelerator("Alt+Mod+I")).toBe("Alt+CmdOrCtrl+I")
  expect(accelerator("")).toBeUndefined()
  expect(bindable("K")).toBe(false)
  expect(bindable("Shift+K")).toBe(false)
  expect(bindable("Mod+K")).toBe(true)
  expect(bindable("F5")).toBe(true)
})
