/** Local positions use the same 100-unit footprint as the dock painting. */
export const YARD = { bay: 22, deck: -12, rail: -35, lift: 10, release: 12, width: 32, depth: 12 }
export const TRANSFER_MS = 4_800
const BOTH_DIRECTIONS = 2
export const CRANE_LOOP_MS = TRANSFER_MS * BOTH_DIRECTIONS

// Seat the spreader before picking up. Cross only at full clearance. Retract
// empty after the set-down, then approach the same box for the return trip.
const GRIP = { start: 80, end: 560 }
const RAISE = { start: 720, end: 1_440 }
const CROSS = { start: 1_520, end: 3_280 }
const LOWER = { start: 3_360, end: 4_080 }
const RELEASE = { start: 4_240, end: 4_720 }
const SMOOTH = { linear: 3, quadratic: 2 }

function ease(time: number, range: { start: number; end: number }): number {
  const t = Math.max(0, Math.min(1, (time - range.start) / (range.end - range.start)))
  return t * t * (SMOOTH.linear - SMOOTH.quadratic * t)
}

/** Each visible crane owns one pose. Sampling is independent of frame rate,
 * previous visibility and pauses. The same box stays on the destination stack. */
export class CranePose {
  offset = 0
  lift = 0
  clearance = 0
  locked = false

  sample(elapsedMs: number, phase: number): void {
    const cycle = (Math.max(0, elapsedMs) + phase * CRANE_LOOP_MS) % CRANE_LOOP_MS
    const time = Math.min(cycle, CRANE_LOOP_MS - cycle)
    this.offset = (BOTH_DIRECTIONS * ease(time, CROSS) - 1) * YARD.bay
    this.lift = ease(time, RAISE) - ease(time, LOWER)
    this.clearance = (1 - ease(time, GRIP) + ease(time, RELEASE)) * YARD.release
    this.locked = time >= GRIP.end && time <= RELEASE.start
  }
}
