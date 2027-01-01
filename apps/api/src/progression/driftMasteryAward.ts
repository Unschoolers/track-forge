import { DRIVER_XP, hasDriverMasteryCapacity, validDriverCourse } from '../../../../src/domain/progression/driverXp.js'
import { advanceDriftMastery, advanceSoloDriftMastery, driftMasteryStars, DRIFT_MASTERY_STAR_COUNT, type DriftMastery, type SoloDriftFacts } from '../../../../src/domain/progression/driftMastery.js'
import type { CarId } from '../../../../src/domain/carId.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'
import { emptyDriverProgress, preserveLegacyReactions } from './driverProgress.js'
import type { PlayerProgress } from './progress.js'
import type { CupDriftProgressFact } from './driftCupProgressFact.js'

function saveMastery(current: PlayerProgress, course: string, next: DriftMastery | undefined): PlayerProgress {
  if (!next) return current
  const driver = preserveLegacyReactions(current.driverProgress ?? emptyDriverProgress())
  const mastery = driver.driftMastery ?? {}
  const previous = mastery[course]
  if (next === previous) return current
  const before = driftMasteryStars(previous)
  const stars = next.stars
  const gained = Math.max(0, stars - before)
  const completed = DRIFT_MASTERY_STAR_COUNT
  const xp = gained * DRIVER_XP.masteryStar +
    (before < completed && stars === completed ? DRIVER_XP.fullMastery : 0)
  const totalXp = driver.totalXp + xp
  if (!Number.isSafeInteger(totalXp)) throw new Error('Lifetime XP limit reached.')
  return { ...current, driverProgress: { ...driver, totalXp,
    driftMastery: { ...mastery, [course]: next } } }
}

export function awardCupDrift(current: PlayerProgress, fact: CupDriftProgressFact): PlayerProgress {
  const driver = preserveLegacyReactions(current.driverProgress ?? emptyDriverProgress())
  if (!driver.driftMastery?.[fact.course] && !hasDriverMasteryCapacity(driver)) return current
  return saveMastery(current, fact.course,
    advanceDriftMastery(driver.driftMastery?.[fact.course], fact.score, fact.reference))
}

export function awardSoloDrift(current: PlayerProgress, course: string, car: CarId, score: number, facts: SoloDriftFacts): PlayerProgress {
  if (!validDriverCourse(course)) throw new Error('Invalid Drift course identity.')
  if (!Number.isSafeInteger(score) || score < 0) throw new Error('Invalid Solo Drift score.')
  if (!score) return current
  const driver = preserveLegacyReactions(current.driverProgress ?? emptyDriverProgress())
  const previous = driver.driftMastery?.[course]
  if (!previous && !hasDriverMasteryCapacity(driver))
    throw new HttpError(HTTP_STATUS.conflict, 'Drift mastery storage limit reached.')
  return saveMastery(current, course, advanceSoloDriftMastery(previous, car, score, facts))
}
