import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { ReplayProofRejected } from './replayErrors.js'
import { replayWorkers } from './replayWorker.js'
import type { ReplayVerifier, ReplayWorkerRequest, VerifiedProof } from './replayVerifier.js'
import { validatedReplayResult } from './verifiedReplayResult.js'
import { VerifierUnavailable } from './verifierFailure.js'

/** In-process transport, with CPU work confined to the bounded worker pool.
 * No network or Azure configuration is necessary. */
export class LocalVerifier implements ReplayVerifier {
  constructor(private readonly workers: ReplayVerifier = replayWorkers) {}

  async verify(request: ReplayWorkerRequest): Promise<VerifiedProof> {
    const result = await this.execute(request)
    try { return validatedReplayResult(result, request) }
    catch { throw new VerifierUnavailable('validation') }
  }

  private async execute(request: ReplayWorkerRequest): Promise<VerifiedProof> {
    try { return await this.workers.verify(request) }
    catch (error) {
      if (error instanceof ReplayProofRejected || error instanceof VerifierUnavailable) throw error
      if (error instanceof HttpError) {
        if (error.status === HTTP_STATUS.tooManyRequests || error.status === HTTP_STATUS.contentTooLarge) throw error
        if (error.status === HTTP_STATUS.serviceUnavailable) throw new VerifierUnavailable('workerTimeout')
      }
      throw new VerifierUnavailable('worker')
    }
  }
}
