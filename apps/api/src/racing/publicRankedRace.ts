import { RankedProofTiming } from './rankedProofTiming.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isCarId, type CarId } from '../../../../src/domain/carId.js'
import { HttpError } from '../http/http.js'
import { isDigest } from '../tracks/trackBackup.js'
import { leaderboardIdentity } from './rankedIdentity.js'
import { createRaceProofSession, raceProofHash, type RaceProofSession } from '../verification/replayVerification.js'
import { ReplayProofRejected } from '../verification/replayErrors.js'
import { RankedProofHttpError } from './rankedProofHttpError.js'
import { parseRankedProof, RACE_LEDGER_CAS_TRIES, raceProofContention, type PreparedProof, type ProofClaim, type RaceProofSessions, type RaceProofReceipt } from './raceProofLedger.js'
import type { ReplayControl } from '../verification/replayContract.js'
import type { VerifiedProof, ReplayVerifier, ReplayWorkerRequest } from '../verification/replayVerifier.js'

interface PublicRankedDependencies {
  readonly sessions: Pick<RaceProofSessions, 'issue' | 'prepareClaim' | 'requireActive' | 'finish'>
  readonly authorize: (userId: string, trackId: string, revision: string) => Promise<{ content: string }>
  readonly workers: { withReservation<T>(operation: (verifier: ReplayVerifier) => Promise<T>): Promise<T> }
  readonly commit: (result: VerifiedProof, now: number) => Promise<unknown>
  readonly now: () => number
  readonly createSession?: typeof createRaceProofSession
}

type Verification = ProofClaim & { readonly result: VerifiedProof | ReplayProofRejected }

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

  async submit(userId: string, sessionId: string, raw: string, timing = new RankedProofTiming()): Promise<RaceProofReceipt> {
    const { sessions, now } = this.dependencies
    const receivedAt = now()
    const proof = parseRankedProof(sessionId, raw)
    for (let attempt = 0; attempt < RACE_LEDGER_CAS_TRIES; attempt++) {
      const prepared = await timing.measure('ledger', () => sessions.prepareClaim(userId, proof, receivedAt, now()))
      if (prepared.status === 'complete') return prepared.receipt
      const claim = await this.claimAndVerify(prepared, raw, timing)
      if (claim) return this.finalize(claim, proof.controls, timing)
    }
    throw raceProofContention()
  }

  private async finalize(claim: Verification, controls: readonly ReplayControl[], timing: RankedProofTiming): Promise<RaceProofReceipt> {
    const { sessions, commit, now } = this.dependencies
    const { session, result } = claim
    const { userId, sessionId } = session
    if (result instanceof ReplayProofRejected) {
      await sessions.finish(userId, sessionId, claim.leaseId, now(), 'rejected')
      throw new RankedProofHttpError(HTTP_STATUS.badRequest, `Race proof rejected: ${result.message}`, 'proof-rejected')
    }
    const expectedProofHash = raceProofHash(session, controls)
    requireMatchingProof(result, session, claim.receivedAt, expectedProofHash)
    await timing.measure('ledger', () => sessions.requireActive(userId, sessionId, claim.leaseId, now()))
    await timing.measure('save', () => commit(result, now()))
    const receipt = { leaderboardId: leaderboardIdentity(result.category), timeMicros: result.timeMicros }
    await timing.measure('ledger', () => sessions.finish(userId, sessionId, claim.leaseId, now(), receipt))
    return receipt
  }

  private async claimAndVerify(prepared: Extract<PreparedProof, { status: 'ready' }>, raw: string, timing: RankedProofTiming): Promise<Verification | undefined> {
    const { authorize, workers, now } = this.dependencies
    const { session } = prepared
    const { userId } = session
    if (session.setup.cup) throw new Error('Cup sessions cannot publish ranked race records.')
    const { content } = await timing.measure('authorize', () => authorize(userId, session.trackId, session.revision))
    // Reserve replay capacity before a ledger claim spends an attempt.
    return workers.withReservation(verifier => timing.measure('slot', async () => {
      const claim = await timing.measure('claim', () => prepared.claim(now()))
      if (!claim) return undefined
      const result = await timing.measure('verify', () => verifyClaim(verifier, { session, userId, content, raw, receivedAt: claim.receivedAt }))
      return { ...claim, result }
    }))
  }
}

async function verifyClaim(verifier: ReplayVerifier, request: ReplayWorkerRequest): Promise<VerifiedProof | ReplayProofRejected> {
  try { return await verifier.verify(request) }
  catch (error) {
    if (error instanceof HttpError && error.status === HTTP_STATUS.tooManyRequests) {
      throw new RankedProofHttpError(error.status, error.message, 'verification-busy')
    }
    if (error instanceof ReplayProofRejected) return error
    throw error
  }
}

function matchesRankedCategory(category: VerifiedProof['category'], session: RaceProofSession): boolean {
  return category.trackId === session.trackId && category.revision === session.revision &&
    category.physicsVersion === session.physicsVersion && category.car === session.setup.car &&
    category.laps === session.setup.laps && category.mode === 'time-trial' &&
    category.difficulty === 'normal' && category.build === 'stock'
}

function requireMatchingProof(result: VerifiedProof, session: RaceProofSession, receivedAt: number, expectedProofHash: string): void {
  if (result.proofHash !== expectedProofHash || result.userId !== session.userId || result.sessionId !== session.sessionId ||
      result.finishedAt !== receivedAt || !matchesRankedCategory(result.category, session)) {
    throw new Error('Verified result does not match its persisted session.')
  }
}
