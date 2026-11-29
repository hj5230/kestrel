// When the transcript follows new output. Direction decides, not position alone: a slow upward scroll stays within
// a few pixels of the end for many scroll events, and re-following there snapped it back down each time.
export const BOTTOM_SLACK = 8

/** `moved` is the change in scrollTop since the last scroll event, `distance` how far the view is from the end. */
export function nextStick(stuck: boolean, moved: number, distance: number): boolean {
  // Up and away from the end: stop following. Distance 0 is the browser clamping after the content shrank.
  if (moved < 0 && distance >= 1) return false
  // Down to the end: follow again.
  if (moved > 0 && distance <= BOTTOM_SLACK) return true
  return stuck
}
