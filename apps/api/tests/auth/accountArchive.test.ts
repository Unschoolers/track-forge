import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ArchiveOwnerDeleting, archiveReplacedOwner } from '../../src/auth/accountArchive.js'
import { deletionJobId } from '../../src/account/accountDeletionContract.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

const storage = vi.hoisted(() => {
  const readArchive = vi.fn()
  const readProgress = vi.fn()
  const item = vi.fn((id: string) => ({ read: id === 'progress' ? readProgress : readArchive }))
  return { readArchive, readProgress, container: { item }, session: vi.fn(), batch: vi.fn(), identity: vi.fn() }
})
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => storage.container }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ requirePartitionSession: storage.session }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: storage.batch }))
vi.mock('../../src/auth/identityStore.js', () => ({ readGuestIdentity: storage.identity }))

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const subject = '123'
const incumbent = `guest_${'a'.repeat(32)}`
const target = `guest_${'b'.repeat(32)}`

function marker(owner: string) {
  return { id: deletionJobId, kind: 'account-archive', userId: owner, subject, replacementOwner: target, archivedAt: 100 }
}

beforeEach(() => {
  vi.clearAllMocks()
  storage.session.mockResolvedValue('current-partition')
  storage.batch.mockResolvedValue(true)
  storage.readArchive.mockResolvedValue({})
  storage.readProgress.mockResolvedValue({})
  storage.identity.mockResolvedValue({
    id: 'guest-identity', userId: incumbent, kind: 'registered', state: 'active', linkSubject: subject, _etag: 'identity-version',
  })
})

describe('account archive', () => {
  it('uses only the incumbent partition and schedules a fenced archive for a numeric owner', async () => {
    await archiveReplacedOwner(config, subject, subject, target)

    expect(storage.session).toHaveBeenCalledWith(storage.container, 'userId', subject)
    expect(storage.container.item).toHaveBeenCalledWith(deletionJobId, subject)
    expect(storage.readArchive).toHaveBeenCalledWith({ sessionToken: 'current-partition' })
    expect(storage.identity).not.toHaveBeenCalled()
    expect(storage.batch).toHaveBeenCalledExactlyOnceWith(config, subject, [
      { operationType: 'Create', resourceBody: { ...marker(subject), archivedAt: expect.any(Number), state: 'awaitingCommit', nextAttempt: expect.any(Number), failures: 0, ttl: -1 } },
    ])
  })

  it('atomically fences the incumbent identity and its progress with their observed ETags', async () => {
    storage.readProgress.mockResolvedValue({ resource: { id: 'progress', userId: incumbent, _etag: 'progress-version' } })

    await archiveReplacedOwner(config, incumbent, subject, target)

    expect(storage.readProgress).toHaveBeenCalledWith({ sessionToken: 'current-partition' })
    expect(storage.batch).toHaveBeenCalledExactlyOnceWith(config, incumbent, [
      { operationType: 'Create', resourceBody: { ...marker(incumbent), archivedAt: expect.any(Number), state: 'awaitingCommit', nextAttempt: expect.any(Number), failures: 0, ttl: -1 } },
      {
        operationType: 'Patch', id: 'guest-identity', ifMatch: 'identity-version',
        resourceBody: {
          condition: 'FROM c WHERE c._etag = "identity-version" AND c.kind = "registered" AND c.state = "active" AND c.linkSubject = "123"',
          operations: [{ op: 'set', path: '/state', value: 'archived' }],
        },
      },
      {
        operationType: 'Patch', id: 'progress', ifMatch: 'progress-version',
        resourceBody: {
          condition: 'FROM c WHERE c._etag = "progress-version"',
          operations: [{ op: 'set', path: '/accountDeletionRequestedAt', value: expect.any(Number) }],
        },
      },
    ])
  })

  it('reconciles an existing matching archive without rewriting it', async () => {
    storage.readArchive.mockResolvedValue({ resource: marker(incumbent) })

    await expect(archiveReplacedOwner(config, incumbent, subject, target)).resolves.toBeUndefined()

    expect(storage.identity).not.toHaveBeenCalled()
    expect(storage.batch).not.toHaveBeenCalled()
  })

  it.each([
    { ...marker(incumbent), kind: 'guest-account-deletion-job' },
    { ...marker(incumbent), replacementOwner: `guest_${'c'.repeat(32)}` },
    { ...marker(incumbent), subject: '456' },
    { ...marker(incumbent), userId: target },
  ])('rejects an occupied fence that does not match the transfer', async resource => {
    storage.readArchive.mockResolvedValue({ resource })

    await expect(archiveReplacedOwner(config, incumbent, subject, target)).rejects.toMatchObject({ status: 409 })

    expect(storage.batch).not.toHaveBeenCalled()
  })

  it('identifies only a matching committed registered deletion as safe to abort', async () => {
    storage.readArchive.mockResolvedValue({ resource: { id: deletionJobId, kind: 'guest-account-deletion-job', userId: incumbent, accountKind: 'registered', linkSubject: subject } })
    storage.identity.mockResolvedValue({ kind: 'registered', state: 'purging', linkSubject: subject })
    await expect(archiveReplacedOwner(config, incumbent, subject, target)).rejects.toBeInstanceOf(ArchiveOwnerDeleting)
    expect(storage.batch).not.toHaveBeenCalled()
  })

  it('does not archive a guest-derived owner whose identity belongs to another subject', async () => {
    storage.identity.mockResolvedValue({ kind: 'registered', state: 'active', linkSubject: '456' })

    await expect(archiveReplacedOwner(config, incumbent, subject, target)).rejects.toMatchObject({ status: 409 })

    expect(storage.batch).not.toHaveBeenCalled()
  })
})
