import { HTTP_STATUS } from '../http/httpStatus.js'
import { isCarId, type CarId } from '../../../../src/domain/carId.js'
import { HttpError } from '../http/http.js'
import { isDigest } from '../tracks/trackBackup.js'
import { leaderboardIdentity } from './rankedIdentity.js'
import { createRaceProofSession, decodeRaceProof, raceProofHash, type RaceProofSession } from '../verification/replayVerification.js'
import { ReplayProofRejected } from '../verification/replayErrors.js'
import { RankedProofHttpError } from './rankedProofHttpError.js'
import type { RaceProofSessions, RaceProofReceipt } from './raceProofLedger.js'
import type { VerifiedProof, ReplayVerifier } from '../verification/replayVerifier.js'

interface PublicRankedDependencies {
  readonly sessions: Pick<RaceProofSessions, 'issue' | 'claim' | 'requireActive' | 'finish'>
  readonly authorize: (userId: string, trackId: string, revision: string) => Promise<{ content: string }>
  readonly workers: ReplayVerifier
  readonly commit: (result: VerifiedProof, now: number) => Promise<unknown>
  readonly now: () => number
  readonly createSession?: typeof createRaceProofSession
}

/** Trusted internal orchestration only. No request may supply a session descriptor,
 * server clock, physics override or verified record. */
export class PublicRankedRace {
  constructor(private readonly dependencies: PublicRankedDependencies) {}

  async issue(userId: string, trackId: string, revision: string, car: CarId) {
    if (!isDigest(trackId) || !isDigest(revision) || !isCarId(car)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid ranked race setup.')
    await this.dependencies.authorize(userId, trackId, revision)
    const now = this.dependencies.now()
    const session = await (this.dependencies.createSession ?? createRaceProofSession)(userId, trackId, revision, { car, laps: 1 }, now)
    await this.dependencies.sessions.issue(session, now)
    const { sessionId, physicsVersion, setup, issuedAt, expiresAt } = session
    return { sessionId, trackId, revision, physicsVersion, setup, issuedAt, expiresAt }
  }

  async submit(userId: string, sessionId: string, raw: string): Promise<RaceProofReceipt> {
    const { sessions, authorize, workers, commit, now } = this.dependencies
    const claim = await sessions.claim(userId, sessionId, raw, now())
    if (claim.status === 'complete') return claim.receipt
    const session = claim.session
    if (session.setup.cup) throw new Error('Cup sessions cannot publish ranked race records.')
    const { content } = await authorize(userId, session.trackId, session.revision)
    let result: VerifiedProof
    try {
      result = await workers.verify({ session, userId, content, raw, receivedAt: claim.receivedAt })
    } catch (error) {
      if (error instanceof HttpError && error.status === HTTP_STATUS.tooManyRequests) {
        throw new RankedProofHttpError(error.status, error.message, 'verification-busy')
      }
      if (!(error instanceof ReplayProofRejected)) throw error
      await sessions.finish(userId, sessionId, claim.leaseId, now(), 'rejected')
      throw new RankedProofHttpError(HTTP_STATUS.badRequest, `Race proof rejected: ${error.message}`, 'proof-rejected')
    }
    const expectedProofHash = raceProofHash(session, decodeRaceProof(session.sessionId, raw).controls)
    requireMatchingProof(result, session, claim.receivedAt, expectedProofHash)
    await sessions.requireActive(userId, sessionId, claim.leaseId, now())
    await commit(result, now())
    const receipt = { leaderboardId: leaderboardIdentity(result.category), timeMicros: result.timeMicros }
    await sessions.finish(userId, sessionId, claim.leaseId, now(), receipt)
    return receipt
  }
}

function requireMatchingProof(result: VerifiedProof, session: RaceProofSession, receivedAt: number, expectedProofHash: string): void {
  const category = result.category
  if (result.proofHash !== expectedProofHash || result.userId !== session.userId || result.sessionId !== session.sessionId ||
      result.finishedAt !== receivedAt || category.trackId !== session.trackId ||
      category.revision !== session.revision || category.physicsVersion !== session.physicsVersion ||
      category.car !== session.setup.car || category.laps !== session.setup.laps ||
      category.mode !== 'time-trial' || category.difficulty !== 'normal' || category.build !== 'stock') {
    throw new Error('Verified result does not match its persisted session.')
  }
}
