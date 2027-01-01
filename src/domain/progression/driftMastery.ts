import { isCarId, type CarId } from '../carId.js'
import { driftScore } from '../race/mixedCup.js'

export const DRIFT_MASTERY_THRESHOLDS = [0, 0.25, 0.5, 0.75, 1] as const

export const DRIFT_MASTERY_STAR_COUNT = DRIFT_MASTERY_THRESHOLDS.length

export interface DriftMastery {
  readonly stars: number
  /** Positive best score retained for clients that predate Solo Drift. */
  readonly bestScore: number
  /** Cup-only comparison target once a Solo score is also present. */
  readonly cupBestScore?: number
  readonly soloBests?: Readonly<Partial<Record<CarId, number>>>
  readonly improved?: true
}

function countSolo(bests: DriftMastery['soloBests'], improved: boolean): number {
  return Object.keys(bests ?? {}).length + (improved ? 1 : 0)
}

export function soloDriftStars(mastery?: DriftMastery): number {
  return countSolo(mastery?.soloBests, mastery?.improved === true)
}

export function driftMasteryStars(mastery?: DriftMastery): number {
  return mastery?.stars ?? 0
}

export function cupDriftBestScore(mastery?: DriftMastery): number {
  if (!mastery) return 0
  if (mastery.cupBestScore !== undefined) return mastery.cupBestScore
  return mastery.soloBests ? 0 : mastery.bestScore
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validSoloBests(value: unknown, bestScore: number): value is NonNullable<DriftMastery['soloBests']> {
  if (!record(value)) return false
  const entries = Object.entries(value)
  return entries.length > 0 && entries.every(([car, score]) =>
    isCarId(car) && driftScore(score) && score > 0 && score <= bestScore)
}

function validScores(value: Record<string, unknown>, stars: number, best: number): boolean {
  const { cupBestScore, soloBests, improved } = value
  if (soloBests === undefined) return cupBestScore === undefined && improved === undefined
  if (!validSoloBests(soloBests, best) || (improved !== undefined && improved !== true)) return false
  if (cupBestScore !== undefined && (!driftScore(cupBestScore) || cupBestScore <= 0 || cupBestScore > best)) return false
  const count = countSolo(soloBests, improved === true)
  return cupBestScore === undefined ? stars === count : stars >= count
}

export function validDriftMastery(value: unknown): value is DriftMastery {
  if (!record(value)) return false
  const { bestScore, stars } = value
  return driftScore(bestScore) && bestScore > 0 && typeof stars === 'number' &&
    Number.isInteger(stars) && stars > 0 && stars <= DRIFT_MASTERY_STAR_COUNT && validScores(value, stars, bestScore)
}

/** Scores are derived from accepted server replay, never a client-selected target. */
export function advanceDriftMastery(previous: DriftMastery | undefined, score: number, reference: number): DriftMastery | undefined {
  if (!driftScore(score) || !driftScore(reference) || reference <= 0) throw new RangeError('Invalid Drift mastery score.')
  if (!score) return previous
  const cupBest = cupDriftBestScore(previous)
  const stars = Math.max(driftMasteryStars(previous),
    DRIFT_MASTERY_THRESHOLDS.filter(threshold => score >= reference * threshold).length)
  if (previous?.stars === stars && cupBest >= score) return previous
  return { ...previous, stars, bestScore: Math.max(previous?.bestScore ?? 0, score),
    ...(previous?.soloBests ? { cupBestScore: Math.max(cupBest, score) } : {}) }
}

export function advanceSoloDriftMastery(previous: DriftMastery | undefined, car: CarId, score: number): DriftMastery | undefined {
  if (!driftScore(score)) throw new RangeError('Invalid Solo Drift score.')
  if (!score) return previous
  const soloBests = { ...previous?.soloBests }
  const previousBest = soloBests[car]
  if (previousBest !== undefined && score <= previousBest) return previous
  soloBests[car] = score
  const improved = previous?.improved === true || previousBest !== undefined
  const bestScore = Math.max(previous?.bestScore ?? 0, score)
  const cupBestScore = cupDriftBestScore(previous)
  const stars = Math.max(driftMasteryStars(previous), countSolo(soloBests, improved))
  return { stars, bestScore, ...(cupBestScore ? { cupBestScore } : {}), soloBests, ...(improved ? { improved: true } : {}) }
}
