import { RankedAdmission } from '../racing/rankedAdmission.js'
import { LocalVerifier } from './localVerifier.js'
import type { ReplayVerifier, ReplayWorkerRequest, VerifiedProof } from './replayVerifier.js'
import { REPLAY_WORKER_CAPACITY } from './replayWorker.js'

export class ReservedReplayVerifier implements ReplayVerifier {
  private readonly admission = new RankedAdmission(REPLAY_WORKER_CAPACITY)

  constructor(private readonly verifier: ReplayVerifier = new LocalVerifier()) {}

  verify(request: ReplayWorkerRequest): Promise<VerifiedProof> {
    return this.withReservation(verifier => verifier.verify(request))
  }

  /** Reserve one verification through preparation and execution. */
  withReservation<T>(operation: (verifier: ReplayVerifier) => Promise<T>): Promise<T> {
    return this.admission.run(() => operation(this.verifier))
  }
}

// One explicit production composition point. Switch this adapter only after
// provisioning and validating a separate service; never silently fall back.
export const raceVerifier = new ReservedReplayVerifier()
