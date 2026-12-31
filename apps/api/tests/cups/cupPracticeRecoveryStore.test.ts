import { expect, it, vi } from 'vitest'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { cosmosPracticeProofStore, newPracticeProofJob } from '../../src/cups/cupPracticeProofStore.js'
import { retireObsoletePractice } from '../../src/cups/cupPracticeRecovery.js'
import { digest } from '../../src/tracks/trackBackup.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
const config = {} as ApiConfig
const session: RaceProofSession = { sessionId: '11111111-1111-4111-8111-111111111111', userId: '111',
  trackId: digest('private track'), revision: digest('course'), physicsVersion: digest('old physics'),
  issuedAt: 0, expiresAt: 900_000, setup: { car: 'blue', laps: 1, seed: 1,
    cup: { attemptId: '22222222-2222-4222-8222-222222222222', revision: digest('manifest'), roundIndex: 0, lighting: 'day', weather: 'clear' } } }
const draftId = digest('draft')
const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[1, 0, 1, 0, 0]] })
const job = { ...newPracticeProofJob(draftId, session, 0, 1), submission: { raw, fingerprint: digest(raw), receivedAt: 1000 } }

it('atomically retires the exact slot and creates a bounded sanitized audit record in the owner partition', async () => {
  const batch = vi.fn().mockResolvedValue({ result: [{ statusCode: 200 }, { statusCode: 201 }] })
  const read = vi.fn().mockResolvedValue({ resource: { ...job, _etag: 'old-etag' } })
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }), items: { batch } } as unknown as ReturnType<typeof cosmosContainer>)
  const store = cosmosPracticeProofStore(config)
  const ref = { userId: session.userId, draftId, sessionId: session.sessionId }
  await retireObsoletePractice(store, ref, digest('new physics'), 2000)
  expect(requireAccountNotDeleting).toHaveBeenCalledWith(config, session.userId)
  expect(batch).toHaveBeenCalledOnce()
  const [operations, partition] = batch.mock.calls[0] ?? []
  expect(partition).toBe(session.userId)
  expect(operations).toMatchObject([
    { operationType: 'Replace', id: job.id, ifMatch: 'old-etag', resourceBody: { submission: { retiredAt: 2000 } } },
    { operationType: 'Create', resourceBody: { kind: 'cup-practice-retirement', userId: session.userId, draftId, sessionId: session.sessionId, retiredAt: 2000, ttl: 7_776_000 } },
  ])
  expect(operations[1].resourceBody).not.toHaveProperty('raw')
  expect(JSON.stringify(operations[1])).not.toContain(raw)
})

it('recovers the immutable calibration and atomically commits only matching Drift evidence', async () => {
  const cup = session.setup.cup
  if (!cup) throw new Error('Missing Cup round')
  const drift = { ...session, setup: { ...session.setup, cup: { ...cup, roundIndex: 1, driftSeconds: 40 } } }
  const calibration = { raceMicros: 12_000_000, driftSeconds: 40, driftPoints: 450 }
  const issued = { ...newPracticeProofJob(draftId, drift, 0, 1, calibration), submission: job.submission }
  const read = vi.fn().mockResolvedValue({ resource: { ...issued, _etag: 'issued-etag' } })
  const batch = vi.fn().mockResolvedValue({ result: [{ statusCode: 200 }, { statusCode: 201 }] })
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }), items: { batch } } as unknown as ReturnType<typeof cosmosContainer>)
  const store = cosmosPracticeProofStore(config)

  await expect(store.read(session.userId)).resolves.toEqual({ job: issued, etag: 'issued-etag' })
  const receipt = { timeMicros: 20_000, driftPoints: 450, verificationMs: 100, proofHash: digest('proof') }
  const complete = { ...issued, submission: { ...issued.submission, receipt } }
  await expect(store.write({ ...complete, submission: { ...complete.submission, receipt: { ...receipt, driftPoints: 449 } } }, 'issued-etag'))
    .rejects.toThrow('does not match the frozen calibration')
  expect(batch).not.toHaveBeenCalled()
  await expect(store.write(complete, 'issued-etag')).resolves.toBe(true)
  expect(batch).toHaveBeenCalledWith([
    { operationType: 'Replace', id: job.id, ifMatch: 'issued-etag', resourceBody: complete },
    { operationType: 'Upsert', resourceBody: expect.objectContaining({ kind: 'cup-practice-certificate', driftPoints: 450 }) },
  ], session.userId)
})

it('requires the stored session to use the frozen discipline and exact clock at each index', async () => {
  const cup = session.setup.cup
  if (!cup) throw new Error('Missing Cup round')
  const drift = { kind: 'drift', driftSeconds: 35, driftPoints: 500 } as const
  const calibration = { rounds: [drift, { kind: 'race', raceMicros: 1_000_000 }, { ...drift, driftSeconds: 60 }] } as const
  const read = vi.fn()
  vi.mocked(cosmosContainer, { partial: true }).mockReturnValue({ item: vi.fn().mockReturnValue({ read }) })
  const store = cosmosPracticeProofStore(config)
  function recover(roundIndex: number, seconds?: number) {
    const context = { ...cup, roundIndex, ...(seconds === undefined ? {} : { driftSeconds: seconds }) }
    const assigned = { ...session, setup: { ...session.setup, cup: context } }
    read.mockResolvedValueOnce({ resource: { ...newPracticeProofJob(draftId, assigned, 0, 1, calibration), _etag: 'etag' } })
    return store.read(session.userId)
  }
  await expect(recover(0, 35)).resolves.toMatchObject({ job: { calibration } })
  await expect(recover(1)).resolves.toMatchObject({ job: { calibration } })
  await expect(recover(2, 60)).resolves.toMatchObject({ job: { calibration } })
  await expect(recover(0)).rejects.toThrow('Invalid stored practice calibration.')
  await expect(recover(1, 35)).rejects.toThrow('Invalid stored practice calibration.')
  await expect(recover(2, 35)).rejects.toThrow('Invalid stored practice calibration.')
  await expect(recover(3)).rejects.toThrow('Invalid stored practice calibration.')
})
