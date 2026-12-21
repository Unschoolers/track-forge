import { GUEST_RETENTION_AGE_MS } from '../../../../src/domain/progression/guestRetention.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { claimLinkedDeletion, createGuestCleanupRepository, guestDeletionJobKind } from '../../src/account/guestCleanupStore.js'
import { GUEST_CLEANUP_BATCH_SIZE } from '../../src/account/guestCleanup.js'
import { DELETION_GRACE_MS, deletionJobId } from '../../src/account/accountDeletionContract.js'

const mocks = vi.hoisted(() => ({
  query: vi.fn(), fetchNext: vi.fn(), batch: vi.fn(), partition: vi.fn(), progress: vi.fn(),
}))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({ items: { query: mocks.query } }) }))
vi.mock('../../src/infrastructure/cosmosErrors.js', () => ({ withCosmosRetry: (fn: () => unknown) => fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ requirePartitionSession: mocks.partition }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: mocks.batch }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ progressDeletionFence: mocks.progress }))

const config = {} as ApiConfig
const now = 100 * 24 * 60 * 60 * 1000
const cutoff = now - GUEST_RETENTION_AGE_MS
const candidate = { id: 'guest-identity' as const, userId: `guest_${'a'.repeat(32)}`, kind: 'guest' as const, state: 'active' as const, lastActiveAt: cutoff, _etag: 'v1' }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.query.mockReturnValue({ fetchNext: mocks.fetchNext })
  mocks.fetchNext.mockResolvedValue({ resources: [candidate], continuationToken: 'next' })
  mocks.partition.mockResolvedValue('session')
  mocks.progress.mockResolvedValue({ operationType: 'Patch', id: 'progress', ifMatch: 'p1' })
  mocks.batch.mockResolvedValue(true)
})

afterEach(() => vi.restoreAllMocks())

describe('guest cleanup Cosmos adapter', () => {
  it('reads one bounded guest-only indexed page and advances the cursor', async () => {
    const repository = createGuestCleanupRepository(config)
    expect(await repository.listCandidates(cutoff, GUEST_CLEANUP_BATCH_SIZE, 'prior')).toEqual({ rows: [candidate], continuation: 'next' })
    const [query, options] = mocks.query.mock.calls[0] ?? []
    expect(query.query).toContain('c.kind = @kind AND c.state = @state AND c.lastActiveAt <= @cutoff')
    expect(query.parameters).toContainEqual({ name: '@kind', value: 'guest' })
    expect(query.parameters).toContainEqual({ name: '@cutoff', value: cutoff })
    expect(options).toMatchObject({ maxItemCount: GUEST_CLEANUP_BATCH_SIZE, continuationToken: 'prior' })
    expect(mocks.fetchNext).toHaveBeenCalledTimes(1)
    mocks.fetchNext.mockResolvedValue({ resources: [], continuationToken: 'prior' })
    await expect(repository.listCandidates(cutoff, 1, 'prior')).rejects.toThrow('did not advance')
  })

  it('atomically claims the observed identity, fences progress, and creates an isolated marker', async () => {
    const claimAt = now + 300_000
    vi.spyOn(Date, 'now').mockReturnValue(claimAt)
    expect(await createGuestCleanupRepository(config).claimAndEnqueue(candidate, cutoff)).toBe(true)
    expect(mocks.progress).toHaveBeenCalledWith(config, candidate.userId, claimAt, 'session')
    const [actualConfig, owner, operations] = mocks.batch.mock.calls[0] ?? []
    expect(actualConfig).toBe(config)
    expect(owner).toBe(candidate.userId)
    expect(operations).toHaveLength(3)
    expect(operations[0]).toMatchObject({ operationType: 'Patch', id: 'guest-identity', ifMatch: 'v1',
      resourceBody: { operations: [{ op: 'set', path: '/state', value: 'purging' }] } })
    expect(operations[0].resourceBody.condition).toContain('c.state = "active"')
    expect(operations[0].resourceBody.condition).toContain(`c.lastActiveAt <= ${cutoff}`)
    expect(operations[1]).toMatchObject({ id: 'progress', ifMatch: 'p1' })
    expect(operations[2]).toEqual({ operationType: 'Create', resourceBody: {
      id: deletionJobId, userId: candidate.userId, kind: guestDeletionJobKind,
      purgeAfter: claimAt + DELETION_GRACE_MS, nextAttempt: claimAt + DELETION_GRACE_MS, releaseAfter: null, failures: 0,
    } })
  })

  it('returns a conditional conflict and refuses malformed or registered candidates', async () => {
    const repository = createGuestCleanupRepository(config)
    mocks.batch.mockResolvedValue(false)
    expect(await repository.claimAndEnqueue(candidate, cutoff)).toBe(false)
    await expect(repository.claimAndEnqueue({ ...candidate, kind: 'registered' } as never, cutoff)).rejects.toThrow('Invalid guest cleanup candidate')
    await expect(repository.claimAndEnqueue({ ...candidate, _etag: '' }, cutoff)).rejects.toThrow('Invalid guest cleanup candidate')
    expect(mocks.batch).toHaveBeenCalledTimes(1)
  })

  it('propagates failures and rejects oversized queries', async () => {
    const repository = createGuestCleanupRepository(config)
    await expect(repository.listCandidates(cutoff, GUEST_CLEANUP_BATCH_SIZE + 1)).rejects.toThrow('Invalid guest cleanup query')
    mocks.progress.mockRejectedValue(new Error('storage unavailable'))
    await expect(repository.claimAndEnqueue(candidate, cutoff)).rejects.toThrow('storage unavailable')
    expect(mocks.batch).not.toHaveBeenCalled()
  })
})


it('only explicitly claims the observed linked identity with its subject and ETag', async () => {
  const identity = { ...candidate, kind: 'registered' as const, linkSubject: '123' }
  expect(await claimLinkedDeletion(config, identity, now)).toBe(true)
  const operations = mocks.batch.mock.calls[0]?.[2]
  expect(operations[0]).toMatchObject({ id: 'guest-identity', ifMatch: 'v1' })
  expect(operations[0].resourceBody.condition).toContain('c.kind = "registered"')
  expect(operations[2].resourceBody).toMatchObject({ kind: guestDeletionJobKind, accountKind: 'registered', linkSubject: '123' })
  await expect(claimLinkedDeletion(config, { ...identity, state: 'linking' }, now)).rejects.toThrow('Invalid linked account')
})

it('records email identity on the deletion job and rejects mismatched subjects', async () => {
  const identity = { ...candidate, kind: 'registered' as const, linkProvider: 'email' as const, linkSubject: `email_${'b'.repeat(64)}` }
  expect(await claimLinkedDeletion(config, identity, now)).toBe(true)
  expect(mocks.batch.mock.calls[0]?.[2][2].resourceBody).toMatchObject({ linkProvider: 'email', linkSubject: identity.linkSubject })
  await expect(claimLinkedDeletion(config, { ...identity, linkSubject: '123' }, now)).rejects.toThrow('Invalid linked account')
})
