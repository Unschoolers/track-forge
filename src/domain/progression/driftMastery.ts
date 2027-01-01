import { driftScore } from '../race/mixedCup.js'

export const DRIFT_MASTERY_THRESHOLDS = [0, 0.25, 0.5, 0.75, 1] as const

export interface DriftMastery {
  readonly stars: number
  readonly bestScore: number
}

export function driftMasteryStars(mastery?: DriftMastery): number {
  return mastery?.stars ?? 0
}

export function validDriftMastery(value: unknown): value is DriftMastery {
  return !!value && typeof value === 'object' && 'stars' in value && 'bestScore' in value &&
    typeof value.stars === 'number' && Number.isInteger(value.stars) && value.stars > 0 &&
    value.stars <= DRIFT_MASTERY_THRESHOLDS.length && driftScore(value.bestScore) && value.bestScore > 0
}

/** Scores are derived from accepted server replay, never a client-selected target. */
export function advanceDriftMastery(previous: DriftMastery | undefined, score: number, reference: number): DriftMastery | undefined {
  if (!driftScore(score) || !driftScore(reference) || reference <= 0) throw new RangeError('Invalid Drift mastery score.')
  if (!score) return previous
  const stars = Math.max(driftMasteryStars(previous), DRIFT_MASTERY_THRESHOLDS.filter(threshold => score >= reference * threshold).length)
  const bestScore = Math.max(previous?.bestScore ?? 0, score)
  return previous?.stars === stars && previous.bestScore === bestScore ? previous : { stars, bestScore }
}
