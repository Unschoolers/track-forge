import { validDriverCourse } from '../../../../src/domain/progression/driverXp.js'
import { driftScore } from '../../../../src/domain/race/mixedCup.js'
import { isDigest } from '../tracks/trackBackup.js'

export interface CupDriftProgressFact {
  readonly jobId: string
  readonly course: string
  readonly score: number
  readonly reference: number
  readonly occurredAt: number
}

export function validCupDriftProgressFact(fact: CupDriftProgressFact): boolean {
  return !!fact && isDigest(fact.jobId) && validDriverCourse(fact.course) && driftScore(fact.score) &&
    fact.score > 0 && driftScore(fact.reference) && fact.reference > 0 &&
    Number.isSafeInteger(fact.occurredAt) && fact.occurredAt >= 0
}

