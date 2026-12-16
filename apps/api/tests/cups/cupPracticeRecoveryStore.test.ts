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
