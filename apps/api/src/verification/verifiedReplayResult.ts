import { describeVerifiedRace } from '../racing/raceRecords.js'
import { decodeRaceProof, raceProofHash, replayBuildIdentity, validReplayDriftPoints } from './replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from './replayVerifier.js'
import { VerifierUnavailable } from './verifierFailure.js'

const MAX_VERIFIED_TIME_MICROS = 300_000_000

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function sameCategory(category: unknown, session: ReplayWorkerRequest['session']): boolean {
  return object(category) && category.trackId === session.trackId && category.revision === session.revision &&
    category.physicsVersion === session.physicsVersion && category.car === session.setup.car &&
    category.laps === session.setup.laps && category.mode === 'time-trial' &&
    category.difficulty === 'normal' && category.build === replayBuildIdentity(session.setup)
}

/** Both transports validate the same identity, proof hash and ghost contract. */
export function validatedReplayResult(value: unknown, input: ReplayWorkerRequest): VerifiedProof {
  if (!object(value)) throw new VerifierUnavailable('validation')
  const session = input.session
  if (!validReplayDriftPoints(value.driftPoints, session.setup.cup?.driftSeconds, value.driftQuest)) throw new VerifierUnavailable('validation')
  if (value.sessionId !== session.sessionId || value.userId !== session.userId ||
      value.finishedAt !== input.receivedAt || typeof value.timeMicros !== 'number' ||
      value.timeMicros > MAX_VERIFIED_TIME_MICROS ||
      value.proofHash !== raceProofHash(session, decodeRaceProof(session.sessionId, input.raw).controls) ||
      !sameCategory(value.category, session)) throw new VerifierUnavailable('validation')
  const result = value as unknown as VerifiedProof
  describeVerifiedRace(result, input.receivedAt)
  return result
}
