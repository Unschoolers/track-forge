import { HTTP_STATUS } from '../http/httpStatus.js'
import { Worker } from 'node:worker_threads'
import { HttpError } from '../http/http.js'
import { ReplayProofRejected } from './replayErrors.js'
import type { ReplayVerifier, ReplayWorkerRequest, VerifiedProof } from './replayVerifier.js'
import { MAX_TRACK_BYTES, MAX_TRACK_CHARS } from '../tracks/trackBackup.js'
import { MAX_REPLAY_BYTES } from './replayContract.js'

export type { ReplayWorkerRequest, VerifiedProof } from './replayVerifier.js'
export type ReplayWorkerReply = { readonly kind: 'verified'; readonly result: VerifiedProof } | { readonly kind: 'rejected' | 'failed'; readonly reason: string }
export type ReplayWorkerJob = { readonly id: number; readonly request: ReplayWorkerRequest }
export type ReplayWorkerResponse = { readonly id: number; readonly reply: ReplayWorkerReply }
export const REPLAY_WORKER_TIMEOUT_MS = 10_000
export const REPLAY_WORKER_CAPACITY = 2
const MAX_JOBS_PER_WORKER = 32

/** Internal worker boundary. The worker receives only a trusted persisted session.
 * No queuing of unbounded input and no new worker after a slot is exhausted. */
export class ReplayWorkerPool implements ReplayVerifier {
  private active = 0
  private readonly slots = Array.from({ length: REPLAY_WORKER_CAPACITY }, () => new ReplayWorkerSlot())
  constructor(private readonly run?: (request: ReplayWorkerRequest) => Promise<VerifiedProof>) {}
  async verify(request: ReplayWorkerRequest): Promise<VerifiedProof> {
    if (request.content.length > MAX_TRACK_CHARS || Buffer.byteLength(request.content, 'utf8') > MAX_TRACK_BYTES ||
        Buffer.byteLength(request.raw, 'utf8') > MAX_REPLAY_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Race verification input exceeds its limit.')
    if (this.active >= REPLAY_WORKER_CAPACITY) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Race verification is busy. Retry later.')
    this.active++
    try { return await (this.run ? this.run(request) : this.runIsolated(request)) }
    finally { this.active-- }
  }

  private runIsolated(request: ReplayWorkerRequest): Promise<VerifiedProof> {
    let idleSlot: ReplayWorkerSlot | undefined
    for (const slot of this.slots) {
      if (slot.busy) continue
      if (slot.reusable) return slot.verify(request)
      idleSlot ??= slot
    }
    if (!idleSlot) throw new Error('Replay worker admission invariant failed.')
    return idleSlot.verify(request)
  }
}

/** A single-flight worker slot. Never replace a failed worker until termination
 * completes; idle workers do not keep the Node process alive. */
class ReplayWorkerSlot {
  busy = false
  private worker: Worker | undefined
  private broken = false
  private jobs = 0

  get reusable(): boolean { return this.worker !== undefined && !this.needsRetirement }

  private get needsRetirement(): boolean { return this.broken || this.jobs >= MAX_JOBS_PER_WORKER }

  async verify(request: ReplayWorkerRequest): Promise<VerifiedProof> {
    this.busy = true
    try {
      if (this.needsRetirement) await this.retire()
      const worker = this.worker ?? this.start()
      worker.ref()
      const id = ++this.jobs
      try {
        return await exchange(worker, { id, request })
      } catch (error) {
        if (!(error instanceof ReplayProofRejected)) await this.retire()
        throw error
      } finally {
        if (this.worker === worker) worker.unref()
      }
    } finally {
      this.busy = false
    }
  }

  private start(): Worker {
    const worker = new Worker(new URL('../replayWorkerEntry.js', import.meta.url), {
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
    })
    this.worker = worker
    this.jobs = 0
    // Permanent listeners also cover failures while no request is running.
    worker.on('error', () => { this.broken = true })
    worker.on('exit', () => { this.broken = true })
    return worker
  }

  private async retire(): Promise<void> {
    this.broken = true
    if (this.worker) await this.worker.terminate()
    this.worker = undefined
    this.jobs = 0
    this.broken = false
  }
}

/** One request, one response, one deadline. Remove all job listeners before
 * returning the slot. A timeout or mismatched reply retires the entire worker. */
async function exchange(worker: Worker, job: ReplayWorkerJob): Promise<VerifiedProof> {
  let cleanup = () => {}
  try {
    return await new Promise<VerifiedProof>((resolve, reject) => {
      const onMessage = (message: ReplayWorkerResponse) => {
        if (message?.id !== job.id || !message.reply) {
          reject(new Error('Invalid replay worker response.'))
          return
        }
        const reply = message.reply
        if (reply.kind === 'verified') resolve(reply.result)
        else if (reply.kind === 'rejected') reject(new ReplayProofRejected(reply.reason))
        else if (reply.kind === 'failed') reject(new Error(reply.reason))
        else reject(new Error('Invalid replay worker response.'))
      }
      const onError = (error: Error) => { reject(error) }
      const onExit = () => { reject(new Error('Race verifier exited before returning a result.')) }
      const timer = setTimeout(() => reject(new HttpError(HTTP_STATUS.serviceUnavailable, 'Race verification timed out.')), REPLAY_WORKER_TIMEOUT_MS)
      cleanup = () => {
        clearTimeout(timer)
        worker.off('message', onMessage)
        worker.off('error', onError)
        worker.off('exit', onExit)
      }
      worker.once('message', onMessage)
      worker.once('error', onError)
      worker.once('exit', onExit)
      worker.postMessage(job)
    })
  } finally {
    cleanup()
  }
}

// Share the per-process admission limit across requests. A public endpoint will
// also need the persisted per-account quota and deployment-level concurrency limits.
export const replayWorkers = new ReplayWorkerPool()
