import type { PlayerProgress } from './progress.js'
import { recordVerifiedActivity } from './progress.js'
import { cupDriftBestScore } from '../../../../src/domain/progression/driftMastery.js'
import { awardCupDrift } from './driftMasteryAward.js'
import { periodIds, type QuestKind } from '../../../../src/domain/progression/quests.js'
import { validCupDriftProgressFact, type CupDriftProgressFact } from './driftCupProgressFact.js'

/** Only server-derived, durable Cup completion facts reach this helper.
 * Mastery survives a delayed reconciliation. Only still-current quest periods can advance. */
export function applyCupDriftProgress(current: PlayerProgress, fact: CupDriftProgressFact, now: number): PlayerProgress {
  if (!validCupDriftProgressFact(fact) || fact.occurredAt > now) throw new Error('Invalid verified Drift progress.')
  const previous = current.driverProgress?.driftMastery?.[fact.course]
  const mastered = awardCupDrift(current, fact)
  if (periodIds(fact.occurredAt).weekly !== periodIds(now).weekly) return mastered
  const activities: Exclude<QuestKind, 'build'>[] = ['finish']
  if (fact.score >= fact.reference) activities.push('win')
  const cupBest = cupDriftBestScore(previous)
  if (cupBest > 0 && fact.score > cupBest) activities.push('ghost')
  return recordVerifiedActivity(mastered, now, `drift:${fact.jobId}`, { kind: 'race', activities }, fact.occurredAt)
}
