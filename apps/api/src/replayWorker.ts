import { Worker } from 'node:worker_threads'
import { HttpError } from './http.js'
import { ReplayProofRejected } from './replayErrors.js'
import type { RaceProofSession, verifyRaceProof } from './replayVerification.js'
import { MAX_TRACK_BYTES, MAX_TRACK_CHARS } from './trackBackup.js'
import { MAX_REPLAY_BYTES } from './replayContract.js'

export type ReplayWorkerRequest = {
  readonly session: RaceProofSession
  readonly userId: string
  readonly content: string
  readonly raw: string
  readonly receivedAt: number
}
export type VerifiedProof = Awaited<ReturnType<typeof verifyRaceProof>>
export type ReplayWorkerReply = { readonly kind: 'verified'; readonly result: VerifiedProof } | { readonly kind: 'rejected'; readonly reason: string }
export const REPLAY_WORKER_TIMEOUT_MS = 10_000
const MAX_WORKERS = 2

/** Internal worker boundary. The worker receives only a trusted persisted session.
 * No queuing of unbounded input and no new worker after a slot is exhausted. */
export class ReplayWorkerPool {
  private active = 0
  constructor(private readonly run: (request: ReplayWorkerRequest) => Promise<VerifiedProof> = runReplayWorker) {}
  async verify(request: ReplayWorkerRequest): Promise<VerifiedProof> {
    if (request.content.length > MAX_TRACK_CHARS || Buffer.byteLength(request.content, 'utf8') > MAX_TRACK_BYTES ||
        Buffer.byteLength(request.raw, 'utf8') > MAX_REPLAY_BYTES) throw new HttpError(413, 'Race verification input exceeds its limit.')
    if (this.active >= MAX_WORKERS) throw new HttpError(429, 'Race verification is busy. Retry later.')
    this.active++
    try { return await this.run(request) }
    finally { this.active-- }
  }
}

/** Each job is isolated in a fresh thread. Wait for termination before returning
 * its slot to the pool, including errors, deadlines and normal completion. */
async function runReplayWorker(request: ReplayWorkerRequest): Promise<VerifiedProof> {
  const worker = new Worker(new URL('./replayWorkerEntry.js', import.meta.url), {
    workerData: request,
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<VerifiedProof>((resolve, reject) => {
      timer = setTimeout(() => reject(new HttpError(503, 'Race verification timed out.')), REPLAY_WORKER_TIMEOUT_MS)
      worker.once('message', (reply: ReplayWorkerReply) => {
        if (reply.kind === 'verified') resolve(reply.result)
        else if (reply.kind === 'rejected') reject(new ReplayProofRejected(reply.reason))
        else reject(new Error('Invalid replay worker response.'))
      })
      worker.once('error', reject)
      worker.once('exit', () => reject(new Error('Race verifier exited before returning a result.')))
    })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    await worker.terminate()
  }
}

// Share the per-process admission limit across requests. A public endpoint will
// also need the persisted per-account quota and deployment-level concurrency limits.
export const replayWorkers = new ReplayWorkerPool()
