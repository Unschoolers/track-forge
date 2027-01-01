import { CAR_IDS, isCarId, type CarId } from '../carId.js'
import { driftScore } from '../race/mixedCup.js'

const QUARTER = 0.25
const HALF = 0.5
const THREE_QUARTERS = 0.75
export const DRIFT_MASTERY_THRESHOLDS = [0, QUARTER, HALF, THREE_QUARTERS, 1] as const

export const DRIFT_MASTERY_STAR_COUNT = DRIFT_MASTERY_THRESHOLDS.length

export interface DriftMastery {
  readonly stars: number
  /** Positive best score retained for clients that predate Solo Drift. */
  readonly bestScore: number
  /** Cup-only comparison target once a Solo score is also present. */
  readonly cupBestScore?: number
  readonly soloBests?: Readonly<Partial<Record<CarId, number>>>
  readonly improved?: true
  readonly clean?: true
  readonly skill?: true
}

/** Evidence derived by replaying the inputs on the server. */
export interface SoloDriftFacts {
  readonly clean: boolean
  readonly skill: boolean
}

export function validSoloDriftFacts(value: unknown): value is SoloDriftFacts {
  return record(value) && typeof value.clean === 'boolean' && typeof value.skill === 'boolean'
}

type SoloProgress = Pick<DriftMastery, 'soloBests' | 'clean' | 'skill' | 'improved'>

export function soloDriftObjectives(mastery?: SoloProgress) {
  const cars = Object.keys(mastery?.soloBests ?? {}).length
  return { finish: cars > 0, skill: !!mastery?.skill, clean: !!mastery?.clean, improved: !!mastery?.improved,
    allCars: cars === CAR_IDS.length }
}

export function soloDriftStars(mastery?: SoloProgress): number {
  return Object.values(soloDriftObjectives(mastery)).filter(Boolean).length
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

function validFlags(value: Record<string, unknown>): value is Record<string, unknown> & Pick<SoloProgress, 'improved' | 'skill' | 'clean'> {
  return [value.improved, value.skill, value.clean].every(flag => flag === undefined || flag === true)
}

function validScores(value: Record<string, unknown>, stars: number, best: number): boolean {
  const { cupBestScore, soloBests } = value
  if (soloBests === undefined) return [cupBestScore, value.improved, value.clean, value.skill].every(field => field === undefined)
  if (!validSoloBests(soloBests, best) || !validFlags(value)) return false
  const count = soloDriftStars({ ...value, soloBests })
  if (stars < count) return false
  if (cupBestScore !== undefined) return driftScore(cupBestScore) && cupBestScore > 0 && cupBestScore <= best
  // A prior Solo build paid one star per car. Preserve its paid rank without inferring clean or skill.
  const previousCap = Object.keys(soloBests).length + Number(value.improved === true)
  return stars <= Math.max(count, previousCap)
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

function earnedOnRun(previous: DriftMastery | undefined, facts: SoloDriftFacts, improved: boolean): SoloProgress {
  return {
    ...(previous?.improved || improved ? { improved: true } : {}),
    ...(previous?.clean || facts.clean ? { clean: true } : {}),
    ...(previous?.skill || facts.skill ? { skill: true } : {}),
  }
}

function validateSoloRun(car: CarId, score: number, facts: SoloDriftFacts): void {
  if (!driftScore(score) || !isCarId(car) || !validSoloDriftFacts(facts)) throw new RangeError('Invalid Solo Drift finish.')
}

export function advanceSoloDriftMastery(
  previous: DriftMastery | undefined, car: CarId, score: number, facts: SoloDriftFacts,
): DriftMastery | undefined {
  validateSoloRun(car, score, facts)
  if (!score) return previous
  const target = previous?.soloBests?.[car] ?? 0
  const soloBests = { ...previous?.soloBests, [car]: Math.max(target, score) }
  const goals = { ...earnedOnRun(previous, facts, target > 0 && score > target), soloBests }
  const count = soloDriftStars(goals)
  if (score <= target && count === soloDriftStars(previous)) return previous
  const bestScore = Math.max(previous?.bestScore ?? 0, score)
  const cupBestScore = cupDriftBestScore(previous)
  const stars = Math.max(driftMasteryStars(previous), count)
  return { stars, bestScore, ...(cupBestScore ? { cupBestScore } : {}), ...goals }
}
