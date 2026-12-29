import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import type { RaceState } from '@/domain/race/raceState'
import type { GhostOrigin, RaceSessionSnapshot, RaceSplit } from './raceSessionTypes'
import type { GhostRun } from './ghostReplay'
import { ghostPlaybackSplits } from './ghostPlaybackSplits'

const MIN_SECTORS = 2

type Route = Pick<RaceState, 'timingGates' | 'startPathIndex' | 'path' | 'reversed' | 'totalLaps'>

export interface SectorComparison {
  readonly gate: number
  readonly from: number
  readonly to: number
  readonly time: number
  readonly reference: number
  readonly delta: number
}

export interface RaceCoaching {
  readonly route: Route
  readonly origin: GhostOrigin
  readonly estimated: boolean
  readonly laps: readonly (readonly SectorComparison[])[]
}

export function ghostReference(race: RaceState, ghost: GhostRun | null, count: number) {
  if (!ghost) return undefined
  return ghost.splits?.length === count ? ghost.splits : ghostPlaybackSplits(race, ghost)
}

function orderedSplits(splits: readonly RaceSplit[], count: number): boolean {
  return splits.every(({ lap, gate }, i) => lap === Math.floor(i / count) && gate === i % count + 1)
}

function validClock(times: readonly number[], finish: number): boolean {
  const tolerance = 0.001
  return Math.abs((times.at(-1) ?? 0) - finish) <= tolerance &&
    times.every((time, i) => Number.isFinite(time) && time > (times[i - 1] ?? 0))
}

function completeSplits(splits: readonly RaceSplit[], target: readonly number[], count: number, lapCount: number,
  { finish, ghostTime }: { finish: number; ghostTime: number }): boolean {
  if (count < MIN_SECTORS || !splits.length || splits.length !== count * lapCount || target.length !== splits.length) return false
  if (!orderedSplits(splits, count) || !validClock(splits.map(split => split.time), finish) || !validClock(target, ghostTime)) return false
  return true
}

/** Difference of adjacent crossings. Never charge an earlier loss to every later sector. */
export function compareSectors(route: Route, splits: readonly RaceSplit[], target: readonly number[],
  finish: number, ghostTime: number): readonly (readonly SectorComparison[])[] | undefined {
  const count = finishGateNumber(route)
  if (!completeSplits(splits, target, count, route.totalLaps, { finish, ghostTime })) return
  const laps = Array.from({ length: route.totalLaps }, (): SectorComparison[] => [])
  for (const [i, split] of splits.entries()) {
    const { gate, lap } = split
    const time = split.time - (splits[i - 1]?.time ?? 0)
    const reference = (target[i] ?? 0) - (target[i - 1] ?? 0)
    const from = gate === 1 ? route.startPathIndex : pendingTimingGateIndex(route, gate - 1)
    const to = pendingTimingGateIndex(route, gate)
    if (!route.path.points[from] || !route.path.points[to] || from === to) return
    laps[lap]?.push({ gate, from, to, time, reference, delta: time - reference })
  }
  return laps
}

/** Compare with the opponent selected at launch, even if the finish just replaced the saved PB. */
export function raceCoaching({ state, result }: RaceSessionSnapshot, ghost: GhostRun | null,
  origin: GhostOrigin | undefined, playback: readonly number[] | undefined): RaceCoaching | undefined {
  if (!state || !origin || !ghost || result?.outcome !== 'finished' || result.playerTime === null || !result.splits) return
  const target = playback ?? ghost.splits
  if (!target) return
  const laps = compareSectors(state, result.splits, target, result.playerTime, ghost.time)
  if (laps) return { route: state, origin, estimated: target !== ghost.splits, laps }
}
