import { decodeRaceProof, raceProofHash } from '../../src/verification/replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../../src/verification/replayWorker.js'

type VerifiedCupRaceOverrides = Pick<Partial<VerifiedProof>, 'userId' | 'finishedAt'> & {
  build?: VerifiedProof['category']['build']
}

export function verifiedCupRaceResult(
  { session, receivedAt, raw, userId }: ReplayWorkerRequest,
  timeMicros: number,
  overrides: VerifiedCupRaceOverrides = {},
): VerifiedProof {
  return {
    userId: overrides.userId ?? userId,
    sessionId: session.sessionId,
    finishedAt: overrides.finishedAt ?? receivedAt,
    timeMicros,
    proofHash: raceProofHash(session, decodeRaceProof(session.sessionId, raw).controls),
    category: { trackId: session.trackId, revision: session.revision, physicsVersion: session.physicsVersion,
      car: session.setup.car, laps: session.setup.laps, mode: 'time-trial', difficulty: 'normal',
      build: overrides.build ?? 'stock', direction: 'forward', routeKind: 'circuit' },
    frames: [
      { t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
      { t: timeMicros / 1_000_000, x: 1, y: 0, z: 0, angle: 0, structureRunId: null },
    ],
  }
}

export function cupRaceProofTape(sessionId: string, ticks = 60): string {
  return JSON.stringify({ version: 1, sessionId, controls: [[ticks, 0, 1, 0, 0]] })
}
