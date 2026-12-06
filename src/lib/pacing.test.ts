// The reveal speed follows the model, changes smoothly, and still reads as a stream when a reply arrives at once.
import { expect, test } from "bun:test"
import { ACCEL, ACCEL_PER_WAITING, cut, DECEL, MIN_RATE, startPace, stepPace, type Pace } from "./pacing"

const DT = 1 / 60

function run(p: Pace, available: (t: number) => number, seconds: number) {
  const rates: number[] = []
  let t = 0
  for (; t < seconds; t += DT) {
    p = stepPace(p, available(t), DT)
    rates.push(p.rate)
  }
  return { p, rates }
}

test("a reply that arrives all at once is still revealed over time, not in one frame", () => {
  const { p } = run(startPace(), () => 2000, 0.25)
  expect(p.shown).toBeGreaterThan(0)
  expect(p.shown).toBeLessThan(2000)
})

test("a long reply that arrives at once is fully shown within a few seconds", () => {
  const { p } = run(startPace(), () => 20000, 4)
  expect(p.shown).toBe(20000)
})

test("speed never jumps: each frame's change is within the acceleration bounds", () => {
  const burst = (t: number) => (t < 0.5 ? 40 * t : t < 1.5 ? 20 + 3000 * (t - 0.5) : 3020)
  const { rates } = run(startPace(), burst, 3)
  for (let i = 1; i < rates.length; i++) {
    const d = rates[i] - rates[i - 1]
    expect(d).toBeLessThanOrEqual((ACCEL + 3020 * ACCEL_PER_WAITING) * DT + 1e-6)
    expect(d).toBeGreaterThanOrEqual(-DECEL * DT - 1e-6)
  }
})

test("a fast model pulls the display up to its own speed", () => {
  const fast = 1500
  const { p } = run(startPace(), (t) => fast * t, 6)
  expect(p.rate).toBeGreaterThan(fast * 0.8)
  // Close behind the model, not falling further back.
  expect(fast * 6 - p.shown).toBeLessThan(fast * 1.5)
})

test("a short pause does not stall the reveal: the speed eases down instead of dropping", () => {
  const p0: Pace = { shown: 100, rate: 400 }
  const p1 = stepPace(p0, 300, DT)
  expect(p1.rate).toBeGreaterThanOrEqual(400 - DECEL * DT - 1e-6)
  expect(stepPace({ shown: 10, rate: 0 }, 10, DT).rate).toBeGreaterThanOrEqual(0)
  expect(MIN_RATE).toBeGreaterThan(0)
})

test("never shows more than has arrived, and never splits a surrogate pair", () => {
  expect(stepPace({ shown: 5, rate: 5000 }, 6, 1).shown).toBe(6)
  expect(cut("a😀b", 2)).toBe("a")
  expect(cut("a😀b", 3)).toBe("a😀")
})
