import { decodeWeeklyCupConfiguration, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import { isDigest, object } from '@/application/progression/cloudProgressWire'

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
