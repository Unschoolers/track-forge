import { isEmailSubject } from '../auth/emailBinding.js'
import type { OperationInput } from '@azure/cosmos'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { DELETION_GRACE_MS, deletionJobId } from './accountDeletionContract.js'
import { progressDeletionFence } from './accountDeletionStore.js'
import { GUEST_CLEANUP_BATCH_SIZE, isInactiveGuest, type GuestCleanupCandidate, type GuestCleanupRepository } from './guestCleanup.js'

/** Deliberately excluded from the existing account deletion worker. Integrating
 * this queue requires a worker that retains the purging identity tombstone
 * through both sweeps and release, plus an always-on identity admission fence. */
export const guestDeletionJobKind = 'guest-account-deletion-job'

export function createGuestCleanupRepository(config: ApiConfig): GuestCleanupRepository {
  return {
    async listCandidates(cutoff, limit, continuation) {
      if (!Number.isSafeInteger(cutoff) || cutoff < 0 || !Number.isSafeInteger(limit) ||
          limit < 1 || limit > GUEST_CLEANUP_BATCH_SIZE) throw new Error('Invalid guest cleanup query.')
      const iterator = cosmosContainer(config, 'players').items.query({
        query: 'SELECT c.id, c.userId, c.kind, c.state, c.lastActiveAt, c._etag FROM c WHERE c.id = @id AND c.kind = @kind AND c.state = @state AND c.lastActiveAt <= @cutoff',
        parameters: [{ name: '@id', value: 'guest-identity' }, { name: '@kind', value: 'guest' },
          { name: '@state', value: 'active' }, { name: '@cutoff', value: cutoff }],
      }, { maxItemCount: limit, continuationTokenLimitInKB: 8, ...(continuation ? { continuationToken: continuation } : {}) })
      const page = await withCosmosRetry(() => iterator.fetchNext())
      if (page.continuationToken && page.continuationToken === continuation) throw new Error('Guest cleanup continuation did not advance.')
      return { rows: page.resources, ...(page.continuationToken ? { continuation: page.continuationToken } : {}) }
    },
    async claimAndEnqueue(candidate, cutoff) {
      if (!isInactiveGuest(candidate, cutoff)) throw new Error('Invalid guest cleanup candidate.')
      return claimGuestDeletion(config, candidate, cutoff, Date.now())
    },
  }
}

/** Atomically fence an active guest and schedule its coordinated erasure. */
export async function claimGuestDeletion(config: ApiConfig, candidate: GuestCleanupCandidate, cutoff: number, now: number): Promise<boolean> {
  if (!isInactiveGuest(candidate, cutoff) || !Number.isSafeInteger(now) || now < cutoff) throw new Error('Invalid guest deletion request.')
  const purgeAfter = now + DELETION_GRACE_MS
  if (!Number.isSafeInteger(purgeAfter)) throw new Error('Invalid guest cleanup deadline.')
  const players = cosmosContainer(config, 'players')
  const token = await requirePartitionSession(players, 'userId', candidate.userId)
  const progress = await progressDeletionFence(config, candidate.userId, now, token)
  const operations: OperationInput[] = [{
    operationType: 'Patch', id: candidate.id, ifMatch: candidate._etag,
    resourceBody: {
      condition: `FROM c WHERE c._etag = ${JSON.stringify(candidate._etag)} AND c.kind = "guest" AND c.state = "active" AND c.lastActiveAt <= ${cutoff}`,
      operations: [{ op: 'set', path: '/state', value: 'purging' }],
    },
  }]
  if (progress) operations.push(progress)
  operations.push({ operationType: 'Create', resourceBody: {
    id: deletionJobId, userId: candidate.userId, kind: guestDeletionJobKind,
    purgeAfter, releaseAfter: null, nextAttempt: purgeAfter, failures: 0,
  } })
  return writePlayerOwnerBatch(config, candidate.userId, operations)
}


/** Only an explicitly authenticated registered owner can enter this path. */
export async function claimLinkedDeletion(config: ApiConfig, identity: import('../auth/identityStore.js').StoredGuestIdentity, now: number): Promise<boolean> {
  if (identity.kind !== 'registered' || identity.state !== 'active' || !identity.linkSubject ||
      !/^guest_[a-f0-9]{32}$/.test(identity.userId) ||
      !(identity.linkProvider === 'email' ? isEmailSubject(identity.linkSubject) :
        identity.linkProvider === undefined && /^[0-9]{1,128}$/.test(identity.linkSubject)) ||
      !identity._etag || !Number.isSafeInteger(now) || !Number.isSafeInteger(now + DELETION_GRACE_MS))
    throw new Error('Invalid linked account deletion request.')
  const token = await requirePartitionSession(cosmosContainer(config, 'players'), 'userId', identity.userId)
  const progress = await progressDeletionFence(config, identity.userId, now, token)
  const operations: OperationInput[] = [{ operationType: 'Patch', id: identity.id, ifMatch: identity._etag,
    resourceBody: { condition: `FROM c WHERE c.kind = "registered" AND c.state = "active" AND c.linkSubject = ${JSON.stringify(identity.linkSubject)}`,
      operations: [{ op: 'set', path: '/state', value: 'purging' }] } }]
  if (progress) operations.push(progress)
  const purgeAfter = now + DELETION_GRACE_MS
  operations.push({ operationType: 'Create', resourceBody: { id: deletionJobId, userId: identity.userId,
    kind: guestDeletionJobKind, accountKind: 'registered', linkSubject: identity.linkSubject,
    ...(identity.linkProvider === 'email' ? { linkProvider: 'email' } : {}),
    purgeAfter, releaseAfter: null, nextAttempt: purgeAfter, failures: 0 } })
  return writePlayerOwnerBatch(config, identity.userId, operations)
}
