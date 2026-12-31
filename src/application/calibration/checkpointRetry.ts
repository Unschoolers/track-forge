import { checkpointGap, checkpointIndex } from '@/application/race/lapTiming'
import type { DriftRun } from '@/domain/race/driftRun'
import type { DriverInput } from '@/domain/race/raceState'
import type { RaceEvent } from '@/domain/race/raceEngine'

export interface LineSplit {
  readonly tick: number
  readonly elapsed: number
}

export interface RaceSplit extends LineSplit {
  readonly speed: number
}

export interface DriftSplit extends LineSplit {
  readonly score: Pick<DriftRun['score'], 'banked' | 'pending' | 'multiplier'>
}

export interface RetryWindow {
  readonly start: number
  readonly end: number
  readonly gain: number
}

export function raceSplits(splits: readonly RaceSplit[], events: readonly RaceEvent[], tick: number,
  gatesPerLap: number, speed: number) {
  if (!events.length) return splits
  let result = splits
  for (const event of events) {
    if (event.type !== 'gate-crossed') continue
    if (checkpointIndex(event.lap, event.gate, gatesPerLap) !== result.length)
      throw new Error('Unexpected Race timing gate order')
    result = [...result, { tick, speed, elapsed: event.time }]
  }
  return result
}

export function driftSplit(splits: DriftSplit[], run: DriftRun) {
  if (run.progress.gate === splits.length) return
  const { banked, pending, multiplier } = run.score
  const elapsed = run.ticks - 1 + (run.progress.finishFraction ?? 1)
  splits.push({ tick: run.ticks, elapsed, score: { banked, pending, multiplier } })
}

export function raceLead(split: RaceSplit, target: RaceSplit) {
  const gap = checkpointGap(split.elapsed, target.elapsed)
  return gap !== null && gap < 0 && split.speed >= target.speed ? -gap : 0
}

// A wider slide can be slower and still be the better Drift line. Elapsed
// ticks only test whether the incumbent's remaining route fits the clock.
// Pending points can justify a retry but never count toward a final score.
export function driftLead(split: DriftSplit, target: DriftSplit, spareTicks: number) {
  const gap = checkpointGap(split.elapsed, target.elapsed)
  if (gap === null || gap >= spareTicks || split.score.multiplier < target.score.multiplier) return 0
  return split.score.banked + split.score.pending - target.score.banked - target.score.pending
}

/** Find the biggest lead this candidate subsequently threw away. The next
 * attempt can steer differently after that crossing, from the actual chassis
 * and scoring state. A final crossing has no remaining sector to retry. */
export function checkpointRetry<T extends LineSplit>(splits: readonly T[], reference: readonly T[],
  ticks: number, lead: (candidate: T, target: T) => number): RetryWindow | undefined {
  let selected: RetryWindow | undefined
  for (let i = 0; i < reference.length - 1; i++) {
    const split = splits[i]
    const target = reference[i]
    if (!split || !target || split.tick >= ticks) break
    const gain = lead(split, target)
    const end = splits[i + 1]?.tick ?? ticks
    if (end > split.tick && gain > (selected?.gain ?? 0)) selected = { start: split.tick, end, gain }
  }
  return selected
}

// Use the pilot's actual braking or turn-in on this line. Its plan already
// accounts for grip, reversed travel and the chosen arm of a split road.
const TURN_IN = 0.35
function steeringSide(input?: DriverInput) {
  return input && Math.abs(input.steering) >= TURN_IN ? Math.sign(input.steering) : 0
}

export function raceTurn(inputs: readonly DriverInput[], sector: RetryWindow) {
  for (let tick = sector.start; tick < sector.end; tick++) {
    const before = inputs[tick - 1]
    const input = inputs[tick]
    if (input?.braking && !before?.braking) return tick
    const side = steeringSide(input)
    if (side && side !== steeringSide(before)) return tick
  }
  return undefined
}

// A slide often uses opposite lock. Only the course's signed bend identity
// can tell us when steering through a transition should start.
export function driftTurn(samples: readonly { ticks: number; progress: Pick<DriftRun['progress'], 'corner'> }[], sector: RetryWindow) {
  let current = 0
  for (const { ticks, progress } of samples) {
    if (ticks >= sector.end) break
    if (ticks < sector.start) current = progress.corner
    else if (progress.corner && current !== progress.corner) return ticks
  }
  return undefined
}
