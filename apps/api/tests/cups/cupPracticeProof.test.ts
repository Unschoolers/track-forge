import { expect, it, vi } from 'vitest'
import { CupPracticeProofService } from '../../src/cups/cupPracticeProof.js'
import { CupPracticeProofProcessor, inlinePracticeProofDispatcher } from '../../src/cups/cupPracticeProofProcessor.js'
import { practiceProofRef, type PracticeProofJob, type PracticeProofStore } from '../../src/cups/cupPracticeProofStore.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { ReplayProofRejected } from '../../src/verification/replayErrors.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../../src/verification/replayWorker.js'

const now = Date.UTC(2026, 11, 16)
const draftId = digest('private draft')
const content = '{"frozen":"course"}'
const session: RaceProofSession = { sessionId: '11111111-1111-4111-8111-111111111111', userId: '111',
  trackId: digest('private practice'), revision: digest(content), physicsVersion: digest('physics'),
  issuedAt: now, expiresAt: now + 900_000,
  setup: { car: 'blue', laps: 1, seed: 1, cup: { attemptId: '22222222-2222-4222-8222-222222222222',
    revision: digest('manifest'), roundIndex: 0, lighting: 'day', weather: 'clear' } } }
const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[1, 0, 1, 0, 0]] })
const ref = { userId: session.userId, draftId, sessionId: session.sessionId }

function fixture() {
  let row: PracticeProofJob | undefined
  let version = 0
  let frozen: string | undefined
  let clock = now + 1000
  const store: PracticeProofStore = {
    async read() { return row ? { job: structuredClone(row), etag: String(version) } : null },
    async write(next, etag, source) {
      if (row ? etag !== String(version) : etag !== undefined) return false
      row = structuredClone(next)
      version++
      if (source !== undefined) frozen = source
      return true
    },
  }
  const verify = vi.fn(async (request: ReplayWorkerRequest): Promise<VerifiedProof> => {
    expect(row?.submission?.raw).toBe(raw)
    expect(request.content).toBe(content)
    expect(request.receivedAt).toBe(now + 1000)
    return { sessionId: session.sessionId, userId: session.userId, finishedAt: request.receivedAt,
      timeMicros: 120_000, frames: [], proofHash: digest('verified proof'),
      category: { trackId: session.trackId, revision: session.revision, physicsVersion: session.physicsVersion,
        car: 'blue', difficulty: 'normal', mode: 'time-trial', routeKind: 'circuit', direction: 'forward', laps: 1, build: 'stock' } }
  })
  const processor = new CupPracticeProofProcessor({ store, course: async () => {
    if (!frozen) throw new Error('Missing frozen course.')
    return frozen
  }, verify, now: () => clock })
  const service = new CupPracticeProofService(store, inlinePracticeProofDispatcher(processor))
  return { store, processor, verify, service, row: () => row, setClock: (value: number) => { clock = value } }
}

it('persists exact proof before inline processing and returns the same receipt on duplicate submission', async () => {
  const f = fixture()
  expect(await f.service.start(draftId, session, content)).toMatchObject({ status: 'issued' })
  expect(await f.service.submit(ref, raw, now + 1000)).toMatchObject({ status: 'verified', timeMicros: 120_000 })
  expect(await f.service.submit(ref, raw, session.expiresAt + 1)).toMatchObject({ status: 'verified' })
  expect(f.verify).toHaveBeenCalledOnce()
  const changed = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[1, 1, 1, 0, 0]] })
  await expect(f.service.submit(ref, changed, now + 2000)).rejects.toThrow('already submitted')
})

it('uses identical processor and original receipt time when dispatch is deferred beyond expiry', async () => {
  const f = fixture()
  const dispatch = vi.fn(async () => {})
  const deferred = new CupPracticeProofService(f.store, { dispatch })
  await deferred.start(draftId, session, content)
  expect(await deferred.submit(ref, raw, now + 1000)).toEqual({ status: 'pending' })
  expect(f.verify).not.toHaveBeenCalled()
  f.setClock(session.expiresAt + 1000)
  const job = f.row()
  if (!job) throw new Error('Missing job.')
  await Promise.all([f.processor.process(practiceProofRef(job)), f.processor.process(practiceProofRef(job))])
  expect(f.verify).toHaveBeenCalledOnce()
  expect(f.row()?.submission?.receipt?.timeMicros).toBe(120_000)
})

it('retains accepted input on transport failure and rejects replacement until recovered', async () => {
  const f = fixture()
  f.verify.mockRejectedValueOnce(new Error('transport unavailable'))
  await f.service.start(draftId, session, content)
  await expect(f.service.submit(ref, raw, now + 1000)).rejects.toThrow('transport unavailable')
  expect(f.row()?.submission).toMatchObject({ raw, receivedAt: now + 1000 })
  await expect(f.service.start(digest('other draft'), session, content)).rejects.toThrow('pending draft')
  f.setClock(now + 17_000)
  expect(await f.service.resume(session.userId, draftId)).toMatchObject({ status: 'verified' })
  expect(f.verify).toHaveBeenCalledTimes(2)
})

it('distinguishes invalid replay from infrastructure failure', async () => {
  const f = fixture()
  f.verify.mockRejectedValueOnce(new ReplayProofRejected('unfinished'))
  await f.service.start(draftId, session, content)
  expect(await f.service.submit(ref, raw, now + 1000)).toEqual({ status: 'rejected' })
  expect(f.row()?.submission?.receipt).toBeUndefined()
  expect(await f.service.submit(ref, raw, now + 1000)).toEqual({ status: 'rejected' })
  expect(f.verify).toHaveBeenCalledOnce()
})

it('reuses a certified slot without spending quota even if issuance raced with certification', async () => {
  const f = fixture()
  await f.service.start(draftId, session, content)
  await f.service.submit(ref, raw, now + 1000)
  const retry = { ...session, sessionId: '33333333-3333-4333-8333-333333333333',
    issuedAt: now + 2000, expiresAt: session.expiresAt + 2000 }
  expect(await f.service.start(draftId, retry, content)).toMatchObject({ status: 'verified', timeMicros: 120_000 })
  expect(f.row()?.issuedCount).toBe(1)
  expect(f.row()?.session.sessionId).toBe(session.sessionId)
  expect(f.verify).toHaveBeenCalledOnce()
})

it('issues a new session if the physics digest changed', async () => {
  const f = fixture()
  await f.service.start(draftId, session, content)
  await f.service.submit(ref, raw, now + 1000)
  const retry = { ...session, sessionId: '33333333-3333-4333-8333-333333333333',
    physicsVersion: digest('new physics'), issuedAt: now + 2000, expiresAt: session.expiresAt + 2000 }
  expect(await f.service.start(draftId, retry, content)).toMatchObject({ status: 'issued' })
  expect(f.row()?.issuedCount).toBe(2)
  expect(f.row()?.session.physicsVersion).toBe(retry.physicsVersion)
})
