// Regression: scrolling up 1px at a time from the end must never re-follow and snap back down.
import { expect, test } from "bun:test"
import { BOTTOM_SLACK, nextStick } from "./stick-rule"

test("a slow upward scroll near the end stays detached", () => {
  let stuck = true
  for (let distance = 1; distance <= BOTTOM_SLACK + 4; distance++) {
    stuck = nextStick(stuck, -1, distance)
    expect(stuck).toBe(false)
  }
})

test("scrolling back down to the end follows again, but only within the slack", () => {
  expect(nextStick(false, 3, BOTTOM_SLACK + 1)).toBe(false)
  expect(nextStick(false, 3, BOTTOM_SLACK)).toBe(true)
})

test("the browser clamping scrollTop after content shrinks does not detach", () => {
  expect(nextStick(true, -40, 0)).toBe(true)
})
