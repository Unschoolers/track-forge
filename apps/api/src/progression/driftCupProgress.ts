import type { PlayerProgress } from './progress.js'
import { recordVerifiedActivity } from './progress.js'
import { emptyDriverProgress, preserveLegacyReactions } from './driverProgress.js'
import { DRIVER_XP, hasDriverMasteryCapacity } from '../../../../src/domain/progression/driverXp.js'
import { advanceDriftMastery, DRIFT_MASTERY_THRESHOLDS, driftMasteryStars } from '../../../../src/domain/progression/driftMastery.js'
import { periodIds, type QuestKind } from '../../../../src/domain/progression/quests.js'
import { validCupDriftProgressFact, type CupDriftProgressFact } from './driftCupProgressFact.js'

function awardDriftStars(current: PlayerProgress, fact: CupDriftProgressFact): PlayerProgress {
  const driver = preserveLegacyReactions(current.driverProgress ?? emptyDriverProgress())
  const mastery = driver.driftMastery ?? {}
  const previous = mastery[fact.course]
  if (!previous && !hasDriverMasteryCapacity(driver)) return current
  const next = advanceDriftMastery(previous, fact.score, fact.reference)
  if (!next || next === previous) return current
  const before = driftMasteryStars(previous)
  const full = DRIFT_MASTERY_THRESHOLDS.length
  const xp = (next.stars - before) * DRIVER_XP.masteryStar + (before < full && next.stars === full ? DRIVER_XP.fullMastery : 0)
  const totalXp = driver.totalXp + xp
  if (!Number.isSafeInteger(totalXp)) throw new Error('Lifetime XP limit reached.')
  return { ...current, driverProgress: { ...driver, totalXp, driftMastery: { ...mastery, [fact.course]: next } } }
}

/** Only server-derived, durable Cup completion facts reach this helper.
 * Mastery survives a delayed reconciliation. Only still-current quest periods can advance. */
export function applyCupDriftProgress(current: PlayerProgress, fact: CupDriftProgressFact, now: number): PlayerProgress {
  if (!validCupDriftProgressFact(fact) || fact.occurredAt > now) throw new Error('Invalid verified Drift progress.')
  const previous = current.driverProgress?.driftMastery?.[fact.course]
  const mastered = awardDriftStars(current, fact)
  if (periodIds(fact.occurredAt).weekly !== periodIds(now).weekly) return mastered
  const activities: Exclude<QuestKind, 'build'>[] = ['finish']
  if (fact.score >= fact.reference) activities.push('win')
  if (previous && fact.score > previous.bestScore) activities.push('ghost')
  return recordVerifiedActivity(mastered, now, `drift:${fact.jobId}`, { kind: 'race', activities }, fact.occurredAt)
}
