import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { DELETION_FENCE_MS, deletionJobId } from '../../src/account/accountDeletionContract.js'
import { guestDeletionJobKind } from '../../src/account/guestCleanupStore.js'
import { processGuestDeletionJob, readyGuestDeletions, retryGuestDeletion, type GuestDeletionJob } from '../../src/account/guestDeletionWorker.js'

const mocks = vi.hoisted(() => ({ query: vi.fn(), fetchAll: vi.fn(), item: vi.fn(), replace: vi.fn(), delete: vi.fn(), identity: vi.fn(), purge: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({ items: { query: mocks.query }, item: mocks.item }) }))
vi.mock('../../src/infrastructure/cosmosErrors.js', () => ({ withCosmosRetry: (fn: () => unknown) => fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ readCurrentPartitionItem: mocks.identity }))
vi.mock('../../src/account/accountPurge.js', () => ({ purgeAccountData: mocks.purge }))
const config = {} as ApiConfig
const userId = `guest_${'a'.repeat(32)}`
const job: GuestDeletionJob = { id: deletionJobId, userId, kind: guestDeletionJobKind, purgeAfter: 10, releaseAfter: null, nextAttempt: 10, failures: 0, _etag: 'job-v1' }
const purging = { id: 'guest-identity', userId, kind: 'guest', state: 'purging', _etag: 'identity-v1' }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.query.mockReturnValue({ fetchAll: mocks.fetchAll })
  mocks.fetchAll.mockResolvedValue({ resources: [job] })
  mocks.item.mockReturnValue({ replace: mocks.replace, delete: mocks.delete })
  mocks.identity.mockResolvedValue({ resource: purging })
  mocks.purge.mockResolvedValue(undefined)
  mocks.replace.mockResolvedValue({})
  mocks.delete.mockResolvedValue({})
})

describe('isolated guest deletion worker', () => {
  it('only queries the guest queue and rejects unrelated jobs', async () => {
    expect(await readyGuestDeletions(config, 10)).toEqual([job])
    expect(mocks.query.mock.calls[0]?.[0].parameters).toContainEqual({ name: '@kind', value: guestDeletionJobKind })
    mocks.fetchAll.mockResolvedValue({ resources: [{ ...job, userId: '123' }] })
    await expect(readyGuestDeletions(config, 10)).rejects.toThrow('Invalid queued guest deletion')
  })

  it('fails closed before purge for registered, linking, missing and premature identities', async () => {
    for (const resource of [{ ...purging, kind: 'registered' }, { ...purging, state: 'linking' }, null]) {
      mocks.identity.mockResolvedValue({ resource })
      await expect(processGuestDeletionJob(config, job, 10)).rejects.toThrow('identity fence')
    }
    await expect(processGuestDeletionJob(config, { ...job, releaseAfter: 100 }, 10)).rejects.toThrow('premature')
    expect(mocks.purge).not.toHaveBeenCalled()
  })

  it('checkpoints bounded work while preserving the identity and job fences', async () => {
    mocks.purge.mockResolvedValue({ stage: 2 })
    await processGuestDeletionJob(config, job, 10)
    expect(mocks.purge).toHaveBeenCalledWith(config, userId, undefined, true)
    expect(mocks.replace).toHaveBeenCalledWith(expect.objectContaining({ checkpoint: { stage: 2 }, nextAttempt: 10, failures: 0 }),
      { accessCondition: { type: 'IfMatch', condition: 'job-v1' } })
    expect(mocks.delete).not.toHaveBeenCalled()
  })

  it('performs a second sweep after the safety window and keeps the tombstone', async () => {
    await processGuestDeletionJob(config, job, 10)
    expect(mocks.replace).toHaveBeenCalledWith(expect.objectContaining({ releaseAfter: 10 + DELETION_FENCE_MS, nextAttempt: 10 + DELETION_FENCE_MS }), expect.anything())
    const release = { ...job, releaseAfter: 10 + DELETION_FENCE_MS, nextAttempt: 10 + DELETION_FENCE_MS }
    await processGuestDeletionJob(config, release, release.nextAttempt)
    expect(mocks.purge).toHaveBeenCalledTimes(2)
    expect(mocks.item).toHaveBeenCalledWith(deletionJobId, userId)
    expect(mocks.delete).not.toHaveBeenCalled()
    expect(mocks.replace).toHaveBeenLastCalledWith(expect.objectContaining({ releaseAfter: null, nextAttempt: release.nextAttempt + 24 * 60 * 60_000 }), expect.anything())
  })

  it('retries errors with a conditional update and never hides purge failure', async () => {
    mocks.purge.mockRejectedValue(new Error('storage failed'))
    await expect(processGuestDeletionJob(config, job, 10)).rejects.toThrow('storage failed')
    await retryGuestDeletion(config, job, 10)
    expect(mocks.replace).toHaveBeenCalledWith(expect.objectContaining({ failures: 1, nextAttempt: 300_010 }), expect.anything())
  })
})
