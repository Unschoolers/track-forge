import type { RaceProofSession, verifyRaceProof } from './replayVerification.js'

export type ReplayWorkerRequest = {
  readonly session: RaceProofSession
  readonly userId: string
  readonly content: string
  readonly raw: string
  readonly receivedAt: number
}
export type VerifiedProof = Awaited<ReturnType<typeof verifyRaceProof>>

/** Trusted server-only port. Implementations must verify the same persisted
 * session and receipt time, preserve definitive rejection, and bound work. */
export interface ReplayVerifier {
  verify(request: ReplayWorkerRequest): Promise<VerifiedProof>
}
