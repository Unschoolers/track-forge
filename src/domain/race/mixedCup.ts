import { MAX_CUP_ROUNDS } from './cupLineup.js'
import type { CupRoundSettings } from './cupRoundSettings.js'

export const MIXED_CUP_SCORING = 'verified-mixed-v1' as const
export const MIXED_DRIFT_INDEX = 1
export const MIXED_ROUNDS = 2
export const MIXED_ROUND_UNITS = 1_000_000
export const MIXED_TOTAL_UNITS = MIXED_ROUNDS * MIXED_ROUND_UNITS
export const MIXED_DISPLAY_SCALE = 1_000
const MAX_RACE_MICROS = 300_000_000
export const MAX_DRIFT_POINTS = 90_000
const CALIBRATION_FIELDS = 3
const RESULT_FIELDS = 2
const MIN_SECONDS = 10
const MAX_SECONDS = 300

export interface LegacyMixedCupCalibration {
  readonly raceMicros: number
  readonly driftPoints: number
  readonly driftSeconds: number
}
export type MixedCupRoundResult =
  | { readonly kind: 'race'; readonly timeMicros: number }
  | { readonly kind: 'drift'; readonly score: number }

export function isMixedDriftSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= MIN_SECONDS && value <= MAX_SECONDS
}
function raceTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_RACE_MICROS
}
export function driftScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DRIFT_POINTS
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function decodeMixedCupCalibration(value: unknown): MixedCupCalibration | undefined {
  if (!record(value)) return
  if (Object.keys(value).length === 1 && Array.isArray(value.rounds)) return decodeLineup(value.rounds)
  if (Object.keys(value).length !== CALIBRATION_FIELDS) return
  const { raceMicros, driftPoints, driftSeconds } = value
  if (!raceTime(raceMicros) || !driftScore(driftPoints) || !driftPoints || !isMixedDriftSeconds(driftSeconds)) return
  return { raceMicros, driftPoints, driftSeconds }
}
export function decodeMixedCupRoundResult(value: unknown, index: number, calibration?: MixedCupCalibration): MixedCupRoundResult | undefined {
  if (!record(value) || Object.keys(value).length !== RESULT_FIELDS) return
  const kind = calibration ? cupTarget(calibration, index)?.kind : ['race', 'drift'][index]
  if (kind === 'race' && value.kind === 'race' && raceTime(value.timeMicros)) return { kind: 'race', timeMicros: value.timeMicros }
  if (kind === 'drift' && value.kind === 'drift' && driftScore(value.score)) return { kind: 'drift', score: value.score }
  return undefined
}

/** Identical r/(1+r) response for each performance ratio. No clipping at
 * the reference, no elapsed-time tie breaker. Round each to thousandths. */
export function mixedCupBreakdown(calibration: LegacyMixedCupCalibration, raceMicros: number, driftPoints: number) {
  if (!decodeMixedCupCalibration(calibration) || !raceTime(raceMicros) || !driftScore(driftPoints))
    throw new RangeError('Invalid mixed Cup result or reference.')
  const race = scoreCupRound({ kind: 'race', raceMicros: calibration.raceMicros }, { kind: 'race', timeMicros: raceMicros })
  const drift = scoreCupRound({ kind: 'drift', driftPoints: calibration.driftPoints, driftSeconds: calibration.driftSeconds },
    { kind: 'drift', score: driftPoints })
  return { race, drift, points: race + drift }
}

/** The existing lower-first storage index is named timeMs. For this version
 * alone it holds an invertible ordering key. Never display it as elapsed time. */
export function mixedCupScore(calibration: LegacyMixedCupCalibration, raceMicros: number, driftPoints: number) {
  const { points } = mixedCupBreakdown(calibration, raceMicros, driftPoints)
  const rankKey = MIXED_TOTAL_UNITS + 1 - points
  return { points, timeMs: rankKey, rankKey }
}

interface CalibrationResult { readonly timeMicros: number; readonly driftPoints?: number }

/** The same gate applies to newly verified lines and certificates read back from storage. */
export function matchesPracticeCalibration(calibration: MixedCupCalibration | undefined, roundIndex: number,
  result: CalibrationResult): boolean {
  if (!calibration) return result.driftPoints === undefined
  const target = cupTarget(calibration, roundIndex)
  if (target?.kind === 'race')
    return result.driftPoints === undefined && Math.abs(result.timeMicros - target.raceMicros) <= 1
  return target?.kind === 'drift' && result.driftPoints === target.driftPoints
}

export const LINEUP_CUP_SCORING = 'verified-lineup-v2' as const
export type CupRoundTarget =
  | { readonly kind: 'race'; readonly raceMicros: number }
  | { readonly kind: 'drift'; readonly driftPoints: number; readonly driftSeconds: number }
export type MixedCupCalibration = LegacyMixedCupCalibration | { readonly rounds: readonly CupRoundTarget[] }
export type ScoredCup = typeof LINEUP_CUP_SCORING | typeof MIXED_CUP_SCORING

export function isScoredCup(value: unknown): value is ScoredCup {
  return value === MIXED_CUP_SCORING || value === LINEUP_CUP_SCORING
}
export function cupScoring(calibration: MixedCupCalibration): ScoredCup {
  return 'rounds' in calibration ? LINEUP_CUP_SCORING : MIXED_CUP_SCORING
}
export function cupTargets(calibration: MixedCupCalibration): readonly CupRoundTarget[] {
  if ('rounds' in calibration) return calibration.rounds
  const { raceMicros, driftPoints, driftSeconds } = calibration
  return [{ kind: 'race', raceMicros }, { kind: 'drift', driftPoints, driftSeconds }]
}
export function cupTarget(calibration: MixedCupCalibration | undefined, index: number) {
  return calibration && cupTargets(calibration)[index]
}
export function cupDriftSeconds(calibration: MixedCupCalibration | undefined, index: number) {
  const target = cupTarget(calibration, index)
  return target?.kind === 'drift' ? target.driftSeconds : undefined
}
export function cupScoreCeiling(scoring: ScoredCup) {
  return scoring === LINEUP_CUP_SCORING ? MAX_CUP_ROUNDS * MIXED_ROUND_UNITS : MIXED_TOTAL_UNITS
}
function decodeTarget(value: unknown): CupRoundTarget | undefined {
  if (!record(value)) return
  const { kind, raceMicros, driftPoints, driftSeconds } = value
  const count = Object.keys(value).length
  if (kind === 'race' && count === RESULT_FIELDS && raceTime(raceMicros)) return { kind, raceMicros }
  if (kind === 'drift' && count === CALIBRATION_FIELDS && driftScore(driftPoints) && driftPoints > 0 &&
      isMixedDriftSeconds(driftSeconds)) return { kind, driftPoints, driftSeconds }
}
function decodeLineup(raw: readonly unknown[]) {
  if (!raw.length || raw.length > MAX_CUP_ROUNDS) return
  const rounds: CupRoundTarget[] = []
  for (const value of raw) {
    const target = decodeTarget(value)
    if (!target) return
    rounds.push(target)
  }
  return { rounds }
}
function defaultDriftConditions(settings: CupRoundSettings | undefined): boolean {
  return settings?.lighting === 'day' && settings.weather === 'clear'
}

/** Older lineup clients reject custom Drift conditions. Require a compatible release before activation. */
export function cupDriftUsesCustomConditions(calibration: MixedCupCalibration | undefined, settings: readonly CupRoundSettings[] | undefined): boolean {
  return !!calibration && cupTargets(calibration).some((target, index) =>
    target.kind === 'drift' && !defaultDriftConditions(settings?.[index]))
}

export function validCupCalibration(scoring: unknown, value: unknown, settings: readonly CupRoundSettings[] | undefined) {
  const calibration = decodeMixedCupCalibration(value)
  if (!calibration || cupScoring(calibration) !== scoring || !settings) return false
  const targets = cupTargets(calibration)
  return targets.length === settings.length && targets.every((_, index) => settings[index] !== undefined) &&
    ('rounds' in calibration || !cupDriftUsesCustomConditions(calibration, settings))
}

export function scoreCupRound(target: CupRoundTarget, result: MixedCupRoundResult): number {
  if (target.kind === 'race' && result.kind === 'race' && raceTime(result.timeMicros))
    return Math.round(MIXED_ROUND_UNITS * target.raceMicros / (target.raceMicros + result.timeMicros))
  if (target.kind === 'drift' && result.kind === 'drift' && driftScore(result.score))
    return Math.round(MIXED_ROUND_UNITS * result.score / (target.driftPoints + result.score))
  throw new RangeError('Invalid Cup round result.')
}

/** Version-specific offset lets board pages verify the inverse without loading the schedule. */
export function scoredCupResult(calibration: MixedCupCalibration, results: readonly MixedCupRoundResult[]) {
  const valid = decodeMixedCupCalibration(calibration)
  if (!valid) throw new RangeError('Invalid Cup targets.')
  const targets = cupTargets(valid)
  if (targets.length !== results.length) throw new RangeError('Incomplete Cup.')
  const points = targets.reduce((sum, target, index) => {
    const result = results[index]
    if (!result) throw new RangeError('Missing Cup result.')
    return sum + scoreCupRound(target, result)
  }, 0)
  const rankKey = cupScoreCeiling(cupScoring(valid)) + 1 - points
  return { points, timeMs: rankKey, rankKey }
}
