import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { readGuestIdentity } from '../auth/identityStore.js'
import { archiveSubjectDigest, ARCHIVE_RETENTION_MS, accountArchiveKind, validAccountArchive, type StoredAccountArchive } from './accountArchiveContract.js'
import { DELETION_FENCE_MS, deletionJobId } from './accountDeletionContract.js'
import { purgeArchivedAccountData } from './accountPurge.js'

const QUEUE_LIMIT = 4
const RETRY_MS = 5 * 60_000
const MAX_RETRY_MS = 60 * 60_000
const MAX_FAILURES = 8
type Binding = { id: string; userId: string; playerId: string; state: string }

export async function readyAccountArchives(config: ApiConfig, now: number): Promise<StoredAccountArchive[]> {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid archive processing time.')
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<StoredAccountArchive>({
    query: 'SELECT TOP 4 * FROM c WHERE c.id = @id AND c.kind = @kind AND (c.state = @awaiting OR c.state = @retained) AND c.nextAttempt <= @now ORDER BY c.nextAttempt ASC',
    parameters: [{ name: '@id', value: deletionJobId }, { name: '@kind', value: accountArchiveKind },
      { name: '@awaiting', value: 'awaitingCommit' }, { name: '@retained', value: 'retained' }, { name: '@now', value: now }],
  }, { maxItemCount: QUEUE_LIMIT }).fetchAll())
  if (result.resources.length > QUEUE_LIMIT) throw new Error('Invalid archive queue size.')
  return result.resources
}

async function saveArchive(config: ApiConfig, job: StoredAccountArchive, changes: Partial<StoredAccountArchive>): Promise<void> {
  const { _etag, ...value } = job
  await withCosmosRetry(() => cosmosContainer(config, 'players').item(deletionJobId, job.userId)
    .replace({ ...value, ...changes }, { accessCondition: { type: 'IfMatch', condition: _etag } }))
}

async function readArchive(config: ApiConfig, owner: string): Promise<StoredAccountArchive | undefined> {
  try {
    const { resource } = await readCurrentPartitionItem<StoredAccountArchive>(
      cosmosContainer(config, 'players'), 'userId', owner, deletionJobId)
    if (resource && (resource.userId !== owner || !validAccountArchive(resource))) throw new Error('Invalid account archive.')
    return resource ?? undefined
  } catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

async function readBinding(config: ApiConfig, subject: string): Promise<Binding> {
  const { resource } = await readCurrentPartitionItem<Binding>(
    cosmosContainer(config, 'players'), 'userId', subject, 'google-identity')
  if (resource?.id !== 'google-identity' || resource.userId !== subject)
    throw new Error('Archive binding proof unavailable.')
  return resource
}

/** A successor archive can exist only after its owner was previously bound.
 * This proves the first transfer committed even if a later transfer is stalled. */
async function advanceCommitProof(config: ApiConfig, job: StoredAccountArchive, now: number): Promise<void> {
  if (!job.subject) throw new Error('Archive subject unavailable.')
  const binding = await readBinding(config, job.subject)
  const committed = (binding.state === 'bound' || binding.state === 'retired') && binding.playerId === job.replacementOwner
  const successor = committed ? undefined : await readArchive(config, job.replacementOwner)
  const successorCommitted = successor && (successor.subject === job.subject || successor.subjectDigest === archiveSubjectDigest(job.subject)) &&
    successor.replacementOwner !== job.userId
  if (committed || successorCommitted) {
    const purgeAfter = now + ARCHIVE_RETENTION_MS
    if (!Number.isSafeInteger(purgeAfter)) throw new Error('Invalid archive retention deadline.')
    await saveArchive(config, job, { state: 'retained', proofOwner: job.replacementOwner, purgeAfter, releaseAfter: null,
      nextAttempt: purgeAfter, failures: 0 })
    return
  }
  await saveArchive(config, job, { nextAttempt: now + RETRY_MS, failures: 0 })
}

/** Remove the raw provider subject from both tombstones atomically. */
async function finishArchive(config: ApiConfig, job: StoredAccountArchive): Promise<void> {
  if (!job.subject) throw new Error('Archive subject unavailable.')
  const operations: import('@azure/cosmos').OperationInput[] = [{
    operationType: 'Replace', id: deletionJobId, ifMatch: job._etag, resourceBody: {
      id: deletionJobId, kind: accountArchiveKind, userId: job.userId, replacementOwner: job.replacementOwner,
      archivedAt: job.archivedAt, state: 'purged', subjectDigest: archiveSubjectDigest(job.subject), ttl: -1,
    },
  }]
  if (job.userId.startsWith('guest_')) {
    const identity = await readGuestIdentity(config, job.userId)
    if (identity?.kind !== 'registered' || identity.state !== 'archived' || identity.linkSubject !== job.subject)
      throw new Error('Archive identity changed.')
    operations.push({ operationType: 'Replace', id: identity.id, ifMatch: identity._etag, resourceBody: {
      id: identity.id, userId: job.userId, kind: 'registered', state: 'archived', lastActiveAt: 0, ttl: -1,
    } })
  }
  if (!await writePlayerOwnerBatch(config, job.userId, operations)) throw new Error('Archive changed during finalization.')
}

async function processRetained(config: ApiConfig, job: StoredAccountArchive, now: number): Promise<void> {
  // Queue results can be stale. Only current, matching durable state authorizes erasure.
  const current = await readArchive(config, job.userId)
  if (!current || current._etag !== job._etag || current.state !== 'retained' || !current.subject) return
  if (current.purgeAfter === undefined || now < current.purgeAfter ||
      (current.releaseAfter !== null && current.releaseAfter !== undefined && now < current.releaseAfter))
    throw new Error('Account archive retention is still active.')
  const checkpoint = await purgeArchivedAccountData(config, current.userId, current.subject, current.checkpoint)
  if (checkpoint) return saveArchive(config, current, { checkpoint, nextAttempt: now, failures: 0 })
  if (current.releaseAfter === null) {
    const releaseAfter = now + DELETION_FENCE_MS
    if (!Number.isSafeInteger(releaseAfter)) throw new Error('Invalid archive release deadline.')
    const { checkpoint: _previous, ...value } = current
    return saveArchive(config, value, { releaseAfter, nextAttempt: releaseAfter, failures: 0 })
  }
  if (current.releaseAfter === undefined || current.releaseAfter > now) throw new Error('Invalid archive release state.')
  await finishArchive(config, current)
}

export async function processAccountArchive(config: ApiConfig, job: StoredAccountArchive, now: number): Promise<void> {
  if (!validAccountArchive(job) || !Number.isSafeInteger(now) || now < job.archivedAt ||
      job.nextAttempt === undefined || now < job.nextAttempt || job.state === 'purged')
    throw new Error('Invalid or premature account archive.')
  if (job.state === 'awaitingCommit') return advanceCommitProof(config, job, now)
  return processRetained(config, job, now)
}

/** Keep an invalid marker as a permanent fence while removing it from the
 * runnable queue. The caller logs the failure for operator reconciliation. */
async function quarantineArchive(config: ApiConfig, job: StoredAccountArchive): Promise<void> {
  if (job.id !== deletionJobId || job.kind !== accountArchiveKind || !isPlayerId(job.userId) ||
      typeof job._etag !== 'string' || !job._etag) throw new Error('Invalid archive fence address.')
  const { _etag, ...value } = job
  await withCosmosRetry(() => cosmosContainer(config, 'players').item(deletionJobId, job.userId)
    .replace({ ...value, state: 'quarantined', ttl: -1 }, { accessCondition: { type: 'IfMatch', condition: _etag } }))
}

export async function retryAccountArchive(config: ApiConfig, job: StoredAccountArchive, now: number): Promise<void> {
  if (!Number.isSafeInteger(now) || now < 0 || job.state === 'purged') throw new Error('Invalid account archive retry.')
  if (!validAccountArchive(job)) return quarantineArchive(config, job)
  const failures = Math.min(MAX_FAILURES, (job.failures ?? 0) + 1)
  const delay = Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (failures - 1))
  await saveArchive(config, job, { failures, nextAttempt: now + delay })
}
