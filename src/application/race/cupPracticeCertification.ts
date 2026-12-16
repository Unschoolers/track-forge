import type { Track } from '@/domain/model'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { decodeReplaySetup } from '@/domain/race/replayContract'
import { isDigest, object, personalHash } from '@/application/progression/cloudProgressWire'
import type { RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import type { CupPracticeDefinition } from './cupPracticeTransport'

export type PracticeCertificationStatus =
  | { readonly status: 'pending' | 'rejected' }
  | { readonly status: 'verified'; readonly timeMicros: number }
export type PracticeCertification = PracticeCertificationStatus | { readonly status: 'issued'; readonly session: RankedRaceSession }

function decodeIssued(value: unknown, definition: CupPracticeDefinition, track: Track, trackId: string, index: number): RankedRaceSession {
  if (!object(value) || typeof value.sessionId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.sessionId) ||
      value.trackId !== trackId || value.revision !== definition.courseDigests[index] || !isDigest(value.revision) ||
      !isDigest(value.physicsVersion) || typeof value.issuedAt !== 'number' || !Number.isSafeInteger(value.issuedAt) ||
      typeof value.expiresAt !== 'number' || value.expiresAt !== value.issuedAt + 900_000)
    throw new Error('Invalid private practice session.')
  const setup = decodeReplaySetup(value.setup)
  const { snapshot, revision } = definition.configuration
  const settings = cupRoundRaceSettings(snapshot.roundSettings, index, track.lighting)
  if (!setup?.cup || setup.car !== snapshot.car || setup.laps !== settings.laps ||
      setup.cup.revision !== revision || setup.cup.roundIndex !== index ||
      setup.cup.lighting !== settings.lighting || setup.cup.weather !== settings.weather)
    throw new Error('Practice session does not match the frozen round.')
  return { sessionId: value.sessionId, trackId, revision: value.revision, physicsVersion: value.physicsVersion,
    issuedAt: value.issuedAt, expiresAt: value.expiresAt, setup }
}

export function decodePracticeStatus(value: unknown): PracticeCertificationStatus | undefined {
  if (!object(value)) return undefined
  if (value.status === 'pending' || value.status === 'rejected') return { status: value.status }
  if (value.status === 'verified' && typeof value.timeMicros === 'number' && Number.isSafeInteger(value.timeMicros) &&
      value.timeMicros > 0 && value.timeMicros <= 300_000_000 && isDigest(value.proofHash) && isDigest(value.physicsVersion))
    return { status: 'verified', timeMicros: value.timeMicros }
  return undefined
}

export async function decodePracticeCertification(value: unknown, definition: CupPracticeDefinition, track: Track, index = 0): Promise<PracticeCertification> {
  const status = decodePracticeStatus(value)
  if (status) return status
  if (object(value) && value.status === 'issued') {
    const trackId = await personalHash(JSON.stringify(['cup-private-practice', definition.draftId, track.id]))
    return { status: 'issued', session: decodeIssued(value.session, definition, track, trackId, index) }
  }
  throw new Error('Invalid practice certification response.')
}
