import { decodeWeeklyCupConfiguration, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import { isDigest, object } from '@/application/progression/cloudProgressWire'

import { isCarId, type CarId } from '@/domain/carId'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'

export interface CupPracticeDraft {
  readonly id: string
  readonly title: string
  readonly date: string
  readonly car: CarId
  readonly rounds: number
}

function decodePracticeDraft(value: unknown): CupPracticeDraft {
  if (!object(value) || !isDigest(value.id) || typeof value.title !== 'string' ||
      typeof value.date !== 'string' || !isCarId(value.car) || typeof value.rounds !== 'number' ||
      !Number.isInteger(value.rounds) || value.rounds < 1 || value.rounds > MAX_CUP_ROUNDS)
    throw new Error('Invalid private Cup draft summary.')
  return { id: value.id, title: value.title, date: value.date, car: value.car, rounds: value.rounds }
}

export function decodeCupPracticeDrafts(value: unknown): readonly CupPracticeDraft[] {
  if (!object(value) || !Array.isArray(value.items) || value.items.length > 50)
    throw new Error('Invalid private Cup draft list.')
  return value.items.map(decodePracticeDraft)
}

export interface CupPracticeDefinition {
  readonly draftId: string
  readonly configuration: WeeklyCupConfiguration
  readonly courseDigests: readonly string[]
}
export function decodeCupPracticeDefinition(value: unknown, draftId: string): CupPracticeDefinition {
  if (!object(value) || value.draftId !== draftId || !Array.isArray(value.rounds))
    throw new Error('Invalid private Cup definition.')
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  if (configuration?.source !== 'published' || value.rounds.length !== configuration.snapshot.trackIds.length || !configuration.snapshot.trackIds.every(isRemoteCupCourseId))
    throw new Error('Invalid private Cup configuration.')
  const courseDigests = value.rounds.map((round, index) => {
    if (!object(round) || round.trackId !== configuration.snapshot.trackIds[index] || !isDigest(round.contentDigest))
      throw new Error('Invalid private Cup course digest.')
    return round.contentDigest
  })
  return { draftId, configuration, courseDigests }
}
export function assertCupPracticeReceipt(value: unknown, definition: CupPracticeDefinition): void {
  if (!object(value) || value.draftId !== definition.draftId || value.revision !== definition.configuration.revision ||
      !Array.isArray(value.courseDigests) || value.courseDigests.length !== definition.courseDigests.length ||
      !definition.courseDigests.every((digest, index) => Array.isArray(value.courseDigests) && value.courseDigests[index] === digest) ||
      !Array.isArray(value.roundTimesMs) || value.roundTimesMs.length !== definition.courseDigests.length ||
      !value.roundTimesMs.every(time => Number.isSafeInteger(time) && time >= 1 && time <= 3600000) ||
      !isDigest(value.replayDigest)) throw new Error('Invalid practice completion receipt.')
}
