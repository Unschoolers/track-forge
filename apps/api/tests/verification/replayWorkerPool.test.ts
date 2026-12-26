import { EventEmitter, once } from 'node:events'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { MAX_REPLAY_BYTES } from '../../src/verification/replayContract.js'
import { ReplayWorkerPool, type ReplayWorkerJob, type ReplayWorkerReply, type ReplayWorkerRequest, type VerifiedProof } from '../../src/verification/replayWorker.js'

const workers: FakeWorker[] = []
const starting = new EventEmitter()
vi.mock('node:worker_threads', () => ({
  Worker: function MockWorker() {
    const worker = new FakeWorker()
    workers.push(worker)
    starting.emit('worker')
    return worker
  },
}))

class FakeWorker extends EventEmitter {
  readonly ref = vi.fn()
  readonly unref = vi.fn()
  readonly postMessage = vi.fn<(job: ReplayWorkerJob) => void>()
  readonly terminate = vi.fn(async () => 0)

  reply(reply: ReplayWorkerReply): void {
    const job = this.postMessage.mock.lastCall?.[0]
    if (!job) throw new Error('Expected a replay job before sending a worker reply.')
    this.emit('message', { id: job.id, reply })
  }
}

const firstSession = {
  sessionId: 'a'.repeat(36), userId: '111', trackId: 'b'.repeat(64), revision: 'c'.repeat(64),
  physicsVersion: 'd'.repeat(64), issuedAt: 1_800_000_000_000, expiresAt: 1_800_000_900_000,
  setup: { car: 'blue' as const, laps: 1, seed: 123 },
}
const request: ReplayWorkerRequest = {
  session: firstSession, userId: firstSession.userId, content: '{}', raw: '{}', receivedAt: 1_800_000_060_000,
}
const proof: VerifiedProof = {
  sessionId: firstSession.sessionId, userId: request.userId,
  category: {
    trackId: firstSession.trackId, revision: firstSession.revision, physicsVersion: firstSession.physicsVersion,
    car: 'blue', difficulty: 'normal', mode: 'time-trial', routeKind: 'point-to-point',
    direction: 'forward', laps: 1, build: 'stock',
  },
  finishedAt: request.receivedAt, timeMicros: 1_000_000, frames: [], proofHash: 'e'.repeat(64),
}
const secondSession = { ...firstSession, sessionId: 'f'.repeat(36), userId: '222' }
const otherRequest = { ...request, session: secondSession, userId: secondSession.userId }
const otherProof = { ...proof, sessionId: secondSession.sessionId, userId: secondSession.userId }

beforeEach(() => { workers.length = 0 })
afterAll(() => { vi.doUnmock('node:worker_threads') })

function workerAt(index: number): FakeWorker {
  const worker = workers[index]
  if (!worker) throw new Error(`Expected replay worker at index ${index}.`)
  return worker
}

it('caps concurrent work, reopens a rejected slot and refuses oversized input before starting a worker', async () => {
  const pool = new ReplayWorkerPool()
  const oversized = { ...request, raw: 'x'.repeat(MAX_REPLAY_BYTES + 1) }
  await expect(pool.verify(oversized)).rejects.toMatchObject({ status: 413 })
  expect(workers).toHaveLength(0)

  const first = pool.verify(request)
  const second = pool.verify(otherRequest)
  await expect(pool.verify(request)).rejects.toMatchObject({ status: 429 })
  await expect(pool.verify(oversized)).rejects.toMatchObject({ status: 413 })
  expect(workers).toHaveLength(2)
  const worker = workerAt(0)
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ id: 1, request })
  expect(workerAt(1).postMessage).toHaveBeenCalledExactlyOnceWith({ id: 1, request: otherRequest })
  worker.reply({ kind: 'rejected', reason: 'Replay ended before finish.' })
  await expect(first).rejects.toThrow('before finish')
  expect(worker.terminate).not.toHaveBeenCalled()

  const third = pool.verify(request)
  expect(worker.postMessage).toHaveBeenLastCalledWith({ id: 2, request })
  await expect(pool.verify(request)).rejects.toMatchObject({ status: 429 })
  workerAt(1).reply({ kind: 'verified', result: otherProof })
  worker.reply({ kind: 'verified', result: proof })
  expect(await Promise.all([third, second])).toEqual([proof, otherProof])
})

it('retires a failed worker and uses a replacement for the next replay', async () => {
  const pool = new ReplayWorkerPool()
  const failed = pool.verify(request)
  const worker = workerAt(0)
  worker.reply({ kind: 'failed', reason: 'Worker failed.' })
  await expect(failed).rejects.toThrow('Worker failed')
  expect(worker.terminate).toHaveBeenCalledOnce()

  const next = pool.verify(otherRequest)
  const replacement = workerAt(1)
  expect(replacement.postMessage).toHaveBeenCalledExactlyOnceWith({ id: 1, request: otherRequest })
  replacement.reply({ kind: 'verified', result: otherProof })
  await expect(next).resolves.toEqual(otherProof)
})

it('recycles a warm worker before accepting its 33rd replay', async () => {
  const pool = new ReplayWorkerPool()
  for (let jobId = 1; jobId <= 32; jobId++) {
    const pending = pool.verify(request)
    const worker = workerAt(0)
    expect(worker.postMessage).toHaveBeenLastCalledWith({ id: jobId, request })
    worker.reply({ kind: 'verified', result: proof })
    await expect(pending).resolves.toEqual(proof)
  }
  const warm = workerAt(0)
  expect(workers).toHaveLength(1)
  expect(warm.terminate).not.toHaveBeenCalled()

  const started = once(starting, 'worker')
  const next = pool.verify(otherRequest)
  await started
  expect(workers).toHaveLength(2)
  expect(warm.terminate).toHaveBeenCalledOnce()
  const replacement = workerAt(1)
  expect(replacement.postMessage).toHaveBeenCalledExactlyOnceWith({ id: 1, request: otherRequest })
  replacement.reply({ kind: 'verified', result: otherProof })
  await expect(next).resolves.toEqual(otherProof)
})

it.each(['broken', 'exhausted'] as const)('reuses the second idle worker when the first is %s', async condition => {
  const pool = new ReplayWorkerPool()
  const firstWorkerJobs = condition === 'exhausted' ? 32 : 1
  for (let job = 1; job < firstWorkerJobs; job++) {
    const pending = pool.verify(request)
    workerAt(0).reply({ kind: 'verified', result: proof })
    await pending
  }

  const first = pool.verify(request)
  const second = pool.verify(otherRequest)
  const firstWorker = workerAt(0)
  const warmWorker = workerAt(1)
  firstWorker.reply({ kind: 'verified', result: proof })
  warmWorker.reply({ kind: 'verified', result: otherProof })
  await Promise.all([first, second])
  if (condition === 'broken') firstWorker.emit('exit', 1)

  const next = pool.verify(request)
  // A replacement waits for termination. Drain whichever worker receives the proof.
  await new Promise<void>(resolve => setImmediate(resolve))
  workerAt(workers.length - 1).reply({ kind: 'verified', result: proof })

  await expect(next).resolves.toEqual(proof)
  expect(warmWorker.postMessage).toHaveBeenLastCalledWith({ id: 2, request })
  expect(workers).toHaveLength(2)
  expect(firstWorker.terminate).not.toHaveBeenCalled()
})
