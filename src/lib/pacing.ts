// How fast a streamed reply appears. Text arrives in uneven chunks (a word at a time, or the whole reply at once);
// the screen shows it at a speed that follows the model but changes smoothly. The speed moves toward a target at a
// bounded acceleration, so it is piecewise linear in time: it never jumps, it resists a sudden burst (a reply that
// arrives all at once still reads as a stream) and it keeps its pace through a short pause instead of stalling.
// The target is the speed that would clear what is waiting within LAG, never below a readable floor, so a model
// that really is fast pulls the display up to its own speed.
import { signal } from "@preact/signals"

/** Characters per second that always reads as a stream, however little is waiting. */
export const MIN_RATE = 60
/** How far behind the model the screen aims to be, in seconds. */
export const LAG = 0.8
/** Acceleration in characters per second, per second, at rest; more is allowed while a lot is waiting. */
export const ACCEL = 320
/** Extra acceleration per character waiting, so a very long reply never takes much more than a few seconds. */
export const ACCEL_PER_WAITING = 0.6
/** Slowing down is gentler than speeding up: the pace carries through a short gap between chunks. */
export const DECEL = 240

export interface Pace {
  /** Characters shown, fractional between frames. */
  shown: number
  /** Current speed, characters per second. */
  rate: number
}

export const startPace = (): Pace => ({ shown: 0, rate: MIN_RATE })

/** One step of `dt` seconds with `available` characters received so far. */
export function stepPace(p: Pace, available: number, dt: number): Pace {
  const waiting = Math.max(0, available - p.shown)
  const target = Math.max(MIN_RATE, waiting / LAG)
  const up = (ACCEL + waiting * ACCEL_PER_WAITING) * dt
  const rate = p.rate < target ? Math.min(target, p.rate + up) : Math.max(target, p.rate - DECEL * dt)
  return { shown: Math.min(available, p.shown + rate * dt), rate }
}

/** Never cut between the two halves of a surrogate pair. */
export function cut(text: string, n: number): string {
  let end = Math.min(text.length, Math.floor(n))
  const c = text.charCodeAt(end - 1)
  if (end < text.length && c >= 0xd800 && c <= 0xdbff) end--
  return text.slice(0, end)
}

/** Progress per reply block, kept outside the components: the row is re-created when the streamed message is
 *  stored, and the reveal has to carry on where it was rather than show the rest at once. */
const paces = new Map<string, Pace>()

export const paceOf = (id: string) => paces.get(id)
export const setPace = (id: string, p: Pace) => paces.set(id, p)
export const endPace = (id: string) => paces.delete(id)

/** Bumped on each revealed frame, so a view that follows the bottom of the transcript can keep up. */
export const pacingFrame = signal(0)
