/** One stock Race followed by one stock Drift. Portable protocol for API and game. */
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

export interface MixedCupCalibration {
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
function driftScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DRIFT_POINTS
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function decodeMixedCupCalibration(value: unknown): MixedCupCalibration | undefined {
  if (!record(value) || Object.keys(value).length !== CALIBRATION_FIELDS) return
  const { raceMicros, driftPoints, driftSeconds } = value
  if (!raceTime(raceMicros) || !driftScore(driftPoints) || !driftPoints || !isMixedDriftSeconds(driftSeconds)) return
  return { raceMicros, driftPoints, driftSeconds }
}
export function decodeMixedCupRoundResult(value: unknown, index: number): MixedCupRoundResult | undefined {
  if (!record(value) || Object.keys(value).length !== RESULT_FIELDS) return
  if (index === 0 && value.kind === 'race' && raceTime(value.timeMicros)) return { kind: 'race', timeMicros: value.timeMicros }
  if (index === MIXED_DRIFT_INDEX && value.kind === 'drift' && driftScore(value.score)) return { kind: 'drift', score: value.score }
  return undefined
}

/** Identical r/(1+r) response for each performance ratio. No clipping at
 * the reference, no elapsed-time tie breaker. Round each to thousandths. */
export function mixedCupBreakdown(calibration: MixedCupCalibration, raceMicros: number, driftPoints: number) {
  if (!decodeMixedCupCalibration(calibration) || !raceTime(raceMicros) || !driftScore(driftPoints))
    throw new RangeError('Invalid mixed Cup result or reference.')
  const race = Math.round(MIXED_ROUND_UNITS * calibration.raceMicros / (calibration.raceMicros + raceMicros))
  const drift = Math.round(MIXED_ROUND_UNITS * driftPoints / (calibration.driftPoints + driftPoints))
  return { race, drift, points: race + drift }
}

/** The existing lower-first storage index is named timeMs. For this version
 * alone it holds an invertible ordering key. Never display it as elapsed time. */
export function mixedCupScore(calibration: MixedCupCalibration, raceMicros: number, driftPoints: number) {
  const { points } = mixedCupBreakdown(calibration, raceMicros, driftPoints)
  const rankKey = MIXED_TOTAL_UNITS + 1 - points
  return { points, timeMs: rankKey, rankKey }
}

interface CalibrationResult { readonly timeMicros: number; readonly driftPoints?: number }

/** The same gate applies to newly verified lines and certificates read back from storage. */
export function matchesPracticeCalibration(calibration: MixedCupCalibration | undefined, roundIndex: number,
  result: CalibrationResult): boolean {
  if (!calibration) return result.driftPoints === undefined
  if (roundIndex === 0)
    return result.driftPoints === undefined && Math.abs(result.timeMicros - calibration.raceMicros) <= 1
  return roundIndex === MIXED_DRIFT_INDEX && result.driftPoints === calibration.driftPoints
}
