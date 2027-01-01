import type { ApiConfig } from '../infrastructure/config.js'
import { frozenDriftMasteryCourse } from '../tracks/publicationValidation.js'
import { cupTarget } from '../../../../src/domain/race/mixedCup.js'
import type { CupDriftProgressFact } from '../progression/driftCupProgressFact.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import type { OrderedCupAttempt } from './cupOrderedAttempt.js'

async function driftCompletionRound(config: ApiConfig, row: OrderedCupAttempt, index: number,
  occurredAt: number): Promise<CupDriftProgressFact | undefined> {
  const target = cupTarget(row.attempt.calibration, index)
  const round = row.attempt.rounds[index]
  const receipt = row.receipts[index]
  if (target?.kind !== 'drift' || !round || !receipt?.receipt.driftPoints) return
  const frozen = await readRemoteCupCourse(config, round.courseId)
  if (!frozen || frozen.contentDigest !== round.contentDigest || round.driftSeconds !== target.driftSeconds)
    throw new Error('Verified Drift completion course changed.')
  const course = await frozenDriftMasteryCourse(frozen.content, round.courseId, round.settings.laps, target.driftSeconds)
  const { driftQuest } = receipt.receipt
  return { jobId: receipt.jobId, course, score: receipt.receipt.driftPoints, reference: target.driftPoints, occurredAt,
    ...(driftQuest ? { car: row.attempt.car, driftQuest } : {}) }
}

/** Called only after every ordered round, proof identity and frozen reference
 * has been verified. Persist bounded facts with the terminal Cup transaction. */
export async function completedDriftFacts(config: ApiConfig, row: OrderedCupAttempt, occurredAt: number): Promise<readonly CupDriftProgressFact[]> {
  const facts = await Promise.all(row.receipts.map((_, index) => driftCompletionRound(config, row, index, occurredAt)))
  return facts.filter(fact => fact !== undefined)
}
