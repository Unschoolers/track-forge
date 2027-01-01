import { isCarId, type CarId } from '../../../../src/domain/carId.js'
import { validDriftQuestEvidence, type DriftQuestEvidence } from '../../../../src/domain/race/driftQuestFacts.js'
import { validDriverCourse } from '../../../../src/domain/progression/driverXp.js'
import { driftScore } from '../../../../src/domain/race/mixedCup.js'
import { isDigest } from '../tracks/trackBackup.js'

export interface CupDriftProgressFact {
  readonly jobId: string
  readonly course: string
  readonly score: number
  readonly reference: number
  readonly occurredAt: number
  readonly car?: CarId
  readonly driftQuest?: DriftQuestEvidence
}

function validQuestFields({ car, driftQuest }: CupDriftProgressFact): boolean {
  if (driftQuest === undefined) return car === undefined
  return isCarId(car) && validDriftQuestEvidence(driftQuest)
}

export function validCupDriftProgressFact(fact: CupDriftProgressFact): boolean {
  return !!fact && isDigest(fact.jobId) && validDriverCourse(fact.course) && driftScore(fact.score) &&
    fact.score > 0 && driftScore(fact.reference) && fact.reference > 0 &&
    Number.isSafeInteger(fact.occurredAt) && fact.occurredAt >= 0 && validQuestFields(fact)
}

