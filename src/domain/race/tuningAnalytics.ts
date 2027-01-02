import { CAR_IDS, isCarId, type CarId } from '../carId.js'
import { DRIFT_ATTRIBUTES, createDriftBuild, type DriftBuild } from './driftBuild.js'
import { PLAYER_ATTRIBUTES } from './playerStatAllocation.js'
import { createPlayerTuning, type PlayerTuning } from './playerTuningContract.js'

export const TUNING_MODES = ['race', 'drift'] as const
const WEEK_DAYS = 7
const MONTH_DAYS = 30
export const TUNING_WINDOWS = [1, WEEK_DAYS, MONTH_DAYS] as const
export const TUNING_LEVELS = 10
export const TUNING_TOP_LIMIT = 5
export const TUNING_DAY_MS = 86_400_000
export type TuningMode = typeof TUNING_MODES[number]
export type TuningWindowDays = typeof TUNING_WINDOWS[number]
export type UsedSetup = { readonly mode: 'race'; readonly tuning: PlayerTuning | null } | { readonly mode: 'drift'; readonly tuning: DriftBuild }
export type TuningObservation = UsedSetup & { readonly car: CarId; readonly at: number }

export function tuningAttributes(mode: TuningMode): readonly string[] {
  return mode === 'race' ? PLAYER_ATTRIBUTES : DRIFT_ATTRIBUTES
}

export function decodeUsedSetup(value: unknown): UsedSetup | undefined {
  if (!value || typeof value !== 'object' || !('mode' in value) || !('tuning' in value)) return
  try {
    if (value.mode === 'race') return { mode: 'race', tuning: value.tuning === null ? null : createPlayerTuning(value.tuning) }
    if (value.mode === 'drift') return { mode: 'drift', tuning: createDriftBuild(value.tuning) }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    // An unrecognized allocation must not become a stock observation.
    return undefined
  }
}

export function decodeTuningObservation(value: unknown): TuningObservation | undefined {
  if (!value || typeof value !== 'object' || !('car' in value) || !isCarId(value.car) ||
      !('at' in value) || typeof value.at !== 'number' || !Number.isSafeInteger(value.at) || value.at < 0) return
  const setup = decodeUsedSetup(value)
  if (setup) return { ...setup, car: value.car, at: value.at }
}

export function tuningPoints(setup: UsedSetup): readonly number[] {
  if (setup.mode === 'drift') return DRIFT_ATTRIBUTES.map(key => setup.tuning[key])
  const tuning = setup.tuning
  return tuning ? PLAYER_ATTRIBUTES.map(key => tuning.allocation[key]) : []
}

export function recordTuningUsage(previous: readonly TuningObservation[] | undefined, observation: TuningObservation): readonly TuningObservation[] {
  const valid = decodeTuningObservation(observation)
  if (!valid) throw new Error('Invalid completed tuning observation.')
  const current = previous ?? []
  const same = (item: TuningObservation) => item.car === valid.car && item.mode === valid.mode
  const existing = current.find(same)
  if (existing && existing.at > valid.at) return current
  return [...current.filter(item => !same(item) && item.at >= valid.at - TUNING_WINDOWS[2] * TUNING_DAY_MS), valid]
}

export function emptyTuningGroups<T>(create: (mode: TuningMode, car: CarId) => T) {
  return TUNING_MODES.flatMap(mode => CAR_IDS.map(car => create(mode, car)))
}

export interface TuningGroup {
  readonly mode: TuningMode
  readonly car: CarId
  readonly players: number
  readonly stock: number
  readonly heat: readonly (readonly number[])[]
  readonly top: readonly { readonly setup: UsedSetup; readonly players: number }[]
}

export interface TuningWindow {
  readonly days: TuningWindowDays
  readonly groups: readonly TuningGroup[]
  readonly players: Readonly<Record<TuningMode, number>>
}

export interface TuningReport {
  readonly report: 'tuning'
  readonly caughtUpAt: number | null
  readonly windows: readonly TuningWindow[]
}
