import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { ARCHIVE_RETENTION_MS, archiveSubjectDigest, type StoredAccountArchive } from '../../src/account/accountArchiveContract.js'
import { DELETION_FENCE_MS, deletionJobId } from '../../src/account/accountDeletionContract.js'

const storage = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(), purge: vi.fn(), query: vi.fn(), batch: vi.fn(), identity: vi.fn(),
}))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({
    item: (id: string, owner: string) => ({ replace: async (row: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
      const key = `${owner}/${id}`, previous = storage.rows.get(key)
      if (!previous || previous._etag !== options.accessCondition.condition) throw { code: 412 }
      storage.rows.set(key, { ...row, _etag: String(Number(previous._etag) + 1) })
    } }),
    items: { query: storage.query },
  }),
}))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({
  readCurrentPartitionItem: async (_container: unknown, _field: string, owner: string, id: string) => {
    const resource = storage.rows.get(`${owner}/${id}`)
    if (!resource) throw { code: 404 }
    return { resource }
  },
}))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: storage.batch }))
vi.mock('../../src/auth/identityStore.js', () => ({ readGuestIdentity: storage.identity }))
vi.mock('../../src/account/accountPurge.js', () => ({ purgeArchivedAccountData: storage.purge }))
import { processAccountArchive, readyAccountArchives, retryAccountArchive } from '../../src/account/archiveDeletionWorker.js'

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const subject = '123'
const first = `guest_${'a'.repeat(32)}`
const second = `guest_${'b'.repeat(32)}`
const key = (owner: string, id = deletionJobId) => `${owner}/${id}`
function archive(owner = subject, replacement = first): StoredAccountArchive {
  return { id: deletionJobId, kind: 'account-archive', userId: owner, subject, replacementOwner: replacement,
    archivedAt: 100, state: 'awaitingCommit', nextAttempt: 100, failures: 0, ttl: -1, _etag: '1' }
}
function stored(owner = subject): StoredAccountArchive {
  const row = storage.rows.get(key(owner))
  if (!row) throw new Error('Missing test archive.')
  return row as StoredAccountArchive
}
function binding(playerId: string, state: string) {
  storage.rows.set(key(subject, 'google-identity'), { id: 'google-identity', userId: subject, playerId, state })
}
beforeEach(() => {
  storage.rows.clear()
  vi.resetAllMocks()
  storage.rows.set(key(subject), archive())
  storage.purge.mockResolvedValue(undefined)
  storage.batch.mockResolvedValue(true)
})

it('starts retention only after the binding commits', async () => {
  binding(first, 'replacementReserved')
  await processAccountArchive(config, stored(), 100)
  expect(storage.purge).not.toHaveBeenCalled()
  expect(stored().state).toBe('awaitingCommit')
  binding(first, 'bound')
  const now = 1_000_000
  await processAccountArchive(config, stored(), now)
  expect(stored()).toMatchObject({ state: 'retained', purgeAfter: now + ARCHIVE_RETENTION_MS, nextAttempt: now + ARCHIVE_RETENTION_MS })
  await expect(processAccountArchive(config, stored(), now + ARCHIVE_RETENTION_MS - 1)).rejects.toThrow()
  expect(storage.purge).not.toHaveBeenCalled()
})

it('accepts a successor archive as proof even while its replacement is stalled', async () => {
  storage.rows.set(key(first), { ...archive(first, second), state: 'purged', subject: undefined, subjectDigest: archiveSubjectDigest(subject) })
  binding(second, 'replacementReserved')
  await processAccountArchive(config, stored(), 100)
  expect(stored()).toMatchObject({ state: 'retained', proofOwner: first })
  expect(storage.purge).not.toHaveBeenCalled()
})

it('rejects stale queued work before destructive purge', async () => {
  const due = 100 + ARCHIVE_RETENTION_MS
  const job: StoredAccountArchive = { ...archive(), state: 'retained', proofOwner: first, purgeAfter: due, releaseAfter: null, nextAttempt: due }
  storage.rows.set(key(subject), { ...job, _etag: '2' })
  await processAccountArchive(config, job, due)
  expect(storage.purge).not.toHaveBeenCalled()
})

it('resumes checkpoints, sweeps twice and leaves a minimal numeric tombstone', async () => {
  const due = 100 + ARCHIVE_RETENTION_MS
  storage.rows.set(key(subject), { ...archive(), state: 'retained', proofOwner: first, purgeAfter: due, releaseAfter: null, nextAttempt: due })
  storage.purge.mockResolvedValueOnce({ stage: 2 }).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
  await processAccountArchive(config, stored(), due)
  expect(stored().checkpoint).toEqual({ stage: 2 })
  await processAccountArchive(config, stored(), due)
  expect(stored().releaseAfter).toBe(due + DELETION_FENCE_MS)
  await processAccountArchive(config, stored(), due + DELETION_FENCE_MS)
  expect(storage.batch).toHaveBeenCalledWith(config, subject, [{ operationType: 'Replace', id: deletionJobId, ifMatch: expect.any(String),
    resourceBody: expect.objectContaining({ state: 'purged', ttl: -1, subjectDigest: archiveSubjectDigest(subject) }) }])
  expect(storage.purge).toHaveBeenNthCalledWith(2, config, subject, subject, { stage: 2 })
  expect(storage.purge).toHaveBeenCalledTimes(3)
})

it('removes the raw guest subject atomically with the archive tombstone', async () => {
  const due = 100 + ARCHIVE_RETENTION_MS
  storage.rows.set(key(first), { ...archive(first, second), state: 'retained', proofOwner: second,
    purgeAfter: due, releaseAfter: due + DELETION_FENCE_MS, nextAttempt: due + DELETION_FENCE_MS })
  storage.identity.mockResolvedValue({ id: 'guest-identity', kind: 'registered', state: 'archived', linkSubject: subject, _etag: 'identity' })
  await processAccountArchive(config, stored(first), due + DELETION_FENCE_MS)
  expect(storage.batch).toHaveBeenCalledWith(config, first, [
    expect.objectContaining({ operationType: 'Replace', id: deletionJobId }),
    { operationType: 'Replace', id: 'guest-identity', ifMatch: 'identity',
      resourceBody: { id: 'guest-identity', userId: first, kind: 'registered', state: 'archived', lastActiveAt: 0, ttl: -1 } },
  ])
})

it('retries failures without losing the checkpoint', async () => {
  await retryAccountArchive(config, stored(), 200)
  expect(stored()).toMatchObject({ state: 'awaitingCommit', failures: 1, nextAttempt: 300_200 })
})

it('keeps malformed queue entries isolated from healthy entries', async () => {
  storage.query.mockReturnValue({ fetchAll: async () => ({ resources: [archive(), { ...archive(), userId: 'invalid' }] }) })
  const jobs = await readyAccountArchives(config, 100)
  await expect(processAccountArchive(config, jobs[1] as StoredAccountArchive, 100)).rejects.toThrow()
  expect(storage.purge).not.toHaveBeenCalled()
})

it('quarantines a malformed but addressable marker without erasing its fence', async () => {
  const malformed = { ...archive(), subject: 'invalid' }
  storage.rows.set(key(subject), malformed)
  await retryAccountArchive(config, malformed, 200)
  expect(stored()).toMatchObject({ state: 'quarantined', ttl: -1, subject: 'invalid' })
  expect(storage.purge).not.toHaveBeenCalled()
})
