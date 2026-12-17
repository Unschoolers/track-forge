import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { DELETION_FENCE_MS, DELETION_GRACE_MS, deletionJobId } from './accountDeletionContract.js'
import { HttpError } from '../http/http.js'
import { type DeletionCheckpoint, validDeletionCheckpoint } from './accountDeletionCheckpoint.js'

export const accountDeletionEnabled = () => process.env.TRACKFORGE_ACCOUNT_DELETION_ENABLED === 'true'

type Job = { id: typeof deletionJobId; kind: 'account-deletion-job'; userId: string; purgeAfter: number; releaseAfter: number | null; nextAttempt: number; failures: number; checkpoint?: DeletionCheckpoint; _etag?: string }

function jobItem(config: ApiConfig, userId: string) {
  return cosmosContainer(config, 'players').item(deletionJobId, userId)
}

function valid(job: Job, userId = job.userId): boolean {
  return job.id === deletionJobId && job.kind === 'account-deletion-job' && job.userId === userId &&
    /^[0-9]{1,128}$/.test(userId) && Number.isSafeInteger(job.purgeAfter) &&
    (job.releaseAfter === null || Number.isSafeInteger(job.releaseAfter)) && Number.isSafeInteger(job.nextAttempt) &&
    Number.isSafeInteger(job.failures) && job.failures >= 0 && job.failures <= 8 &&
    (job.checkpoint === undefined || validDeletionCheckpoint(job.checkpoint))
}

export async function requireAccountNotDeleting(config: ApiConfig, userId: string) {
  if (!accountDeletionEnabled()) return
  try {
    const row = (await withCosmosRetry(() => jobItem(config, userId).read<Job>())).resource
    if (row) {
      if (!valid(row, userId)) throw new Error('Invalid account deletion job.')
      throw new HttpError(HTTP_STATUS.gone, 'This Track Forge account is being deleted. Sign out on this device.')
    }
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
}

/** Persist the job before acknowledging it. No credentials or email addresses are retained. */
export async function requestAccountDeletion(config: ApiConfig, userId: string, now = Date.now()) {
  if (!/^[0-9]{1,128}$/.test(userId)) throw new Error('Invalid account owner.')
  const document: Job = { id: deletionJobId, userId, kind: 'account-deletion-job', purgeAfter: now + DELETION_GRACE_MS, releaseAfter: null, nextAttempt: now + DELETION_GRACE_MS, failures: 0 }
  try { await withCosmosRetry(() => cosmosContainer(config, 'players').items.create(document)) }
  catch (error) {
    if (!isConflictError(error)) throw error
    const existing = (await withCosmosRetry(() => jobItem(config, userId).read<Job>())).resource
    if (!existing || !valid(existing, userId)) throw new Error('Account deletion already in an inconsistent state.')
  }
}

export async function readyAccountDeletions(config: ApiConfig, now: number) {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<Job>({
    query: 'SELECT TOP 4 c.id, c.userId, c.kind, c.purgeAfter, c.releaseAfter, c.nextAttempt, c.failures, c.checkpoint, c._etag FROM c WHERE c.kind = @kind AND c.nextAttempt <= @now ORDER BY c.nextAttempt ASC',
    parameters: [{ name: '@kind', value: 'account-deletion-job' }, { name: '@now', value: now }],
  }, { maxItemCount: 4 }).fetchAll())
  if (result.resources.some(row => !valid(row) || !row._etag)) throw new Error('Invalid queued account deletion.')
  return result.resources
}

export async function finishAccountDeletion(config: ApiConfig, job: Job, now: number) {
  const { _etag, checkpoint: _checkpoint, ...value } = job
  if (!valid(job) || !_etag) throw new Error('Invalid account deletion job.')
  const item = jobItem(config, job.userId)
  const options = { accessCondition: { type: 'IfMatch' as const, condition: _etag } }
  if (job.releaseAfter === null) await withCosmosRetry(() => item.replace({ ...value, releaseAfter: now + DELETION_FENCE_MS, nextAttempt: now + DELETION_FENCE_MS, failures: 0 }, options))
  else if (job.releaseAfter <= now) await withCosmosRetry(() => item.delete(options))
}

export async function checkpointAccountDeletion(config: ApiConfig, job: Job, checkpoint: DeletionCheckpoint, now: number) {
  const { _etag, ...value } = job
  if (!valid(job) || !_etag || !validDeletionCheckpoint(checkpoint)) throw new Error('Invalid account deletion job.')
  // Rotate behind older ready jobs while remaining eligible for the next timer tick.
  await withCosmosRetry(() => jobItem(config, job.userId).replace({ ...value, checkpoint, failures: 0, nextAttempt: now },
    { accessCondition: { type: 'IfMatch', condition: _etag } }))
}

export async function retryAccountDeletion(config: ApiConfig, job: Job, now: number) {
  const { _etag, ...value } = job
  if (!valid(job) || !_etag) throw new Error('Invalid account deletion job.')
  const failures = Math.min(8, job.failures + 1)
  const delay = Math.min(60 * 60_000, 5 * 60_000 * 2 ** (failures - 1))
  await withCosmosRetry(() => jobItem(config, job.userId).replace({ ...value, failures, nextAttempt: now + delay },
    { accessCondition: { type: 'IfMatch', condition: _etag } }))
}
