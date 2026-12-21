import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { DELETION_FENCE_MS, deletionJobId } from './accountDeletionContract.js'
import { type DeletionCheckpoint, validDeletionCheckpoint } from './accountDeletionCheckpoint.js'
import { purgeAccountData } from './accountPurge.js'
import { guestDeletionJobKind } from './guestCleanupStore.js'
import { isEmailSubject, retireEmailBinding } from '../auth/emailBinding.js'
import { retireGoogleBinding } from '../auth/guestLink.js'

const MAX_READY_JOBS = 4
const MAX_FAILURES = 8
const RETRY_INTERVAL_MS = 300_000
const MAX_RETRY_MS = 3_600_000
const RETRY_MULTIPLIER = 2

export type GuestDeletionJob = {
  id: typeof deletionJobId; userId: string; kind: typeof guestDeletionJobKind
  purgeAfter: number; releaseAfter: number | null; nextAttempt: number; failures: number
  checkpoint?: DeletionCheckpoint; _etag: string
  accountKind?: 'registered'; linkSubject?: string; linkProvider?: 'email'
}

function validJobLink(job: GuestDeletionJob): boolean {
  if (job.accountKind === undefined) return job.linkSubject === undefined && job.linkProvider === undefined
  return job.accountKind === 'registered' && (job.linkProvider === 'email' ? isEmailSubject(job.linkSubject) :
    job.linkProvider === undefined && typeof job.linkSubject === 'string' && /^[0-9]{1,128}$/.test(job.linkSubject))
}

function validGuestJob(job: GuestDeletionJob): boolean {
  return job.id === deletionJobId && isPlayerId(job.userId) && job.userId.startsWith('guest_') &&
    job.kind === guestDeletionJobKind && typeof job._etag === 'string' && job._etag.length > 0 &&
    Number.isSafeInteger(job.purgeAfter) && Number.isSafeInteger(job.nextAttempt) &&
    (job.releaseAfter === null || Number.isSafeInteger(job.releaseAfter)) &&
    Number.isSafeInteger(job.failures) && job.failures >= 0 && job.failures <= MAX_FAILURES &&
    (job.checkpoint === undefined || validDeletionCheckpoint(job.checkpoint)) &&
    validJobLink(job)
}

/** Only the isolated guest-derived owner queue is read. Identity and job kind
 * jointly authorize every erasure; numeric Google owners cannot enter it. */
export async function readyGuestDeletions(config: ApiConfig, now: number): Promise<GuestDeletionJob[]> {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid guest deletion time.')
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<GuestDeletionJob>({
    query: 'SELECT TOP 4 c.id, c.userId, c.kind, c.purgeAfter, c.releaseAfter, c.nextAttempt, c.failures, c.checkpoint, c.accountKind, c.linkSubject, c.linkProvider, c._etag FROM c WHERE c.kind = @kind AND c.nextAttempt <= @now ORDER BY c.nextAttempt ASC',
    parameters: [{ name: '@kind', value: guestDeletionJobKind }, { name: '@now', value: now }],
  }, { maxItemCount: MAX_READY_JOBS }).fetchAll())
  if (result.resources.length > MAX_READY_JOBS || result.resources.some(job => !validGuestJob(job)))
    throw new Error('Invalid queued guest deletion.')
  return result.resources
}

async function requirePurgingGuest(config: ApiConfig, job: GuestDeletionJob): Promise<void> {
  const { userId } = job
  const container = cosmosContainer(config, 'players')
  const { resource } = await readCurrentPartitionItem<{ id: string; userId: string; kind: string; state: string; linkSubject?: string; linkProvider?: 'email'; _etag?: string }>(
    container, 'userId', userId, 'guest-identity')
  if (resource?.id !== 'guest-identity' || resource.userId !== userId ||
      resource.kind !== (job.accountKind ?? 'guest') || resource.state !== 'purging' || !resource._etag ||
      (job.accountKind === 'registered' && (resource.linkSubject !== job.linkSubject || resource.linkProvider !== job.linkProvider)))
    throw new Error('Guest deletion identity fence unavailable.')
}

function jobItem(config: ApiConfig, job: GuestDeletionJob) {
  return cosmosContainer(config, 'players').item(deletionJobId, job.userId)
}

/** A committed purging tombstone stays indefinitely: missing or purging guest
 * identities must be rejected by every auth path. The job is removed only after
 * two bounded sweeps and the existing safety window. */
export async function processGuestDeletionJob(config: ApiConfig, job: GuestDeletionJob, now: number): Promise<void> {
  if (!validGuestJob(job) || !Number.isSafeInteger(now) || now < job.nextAttempt || now < job.purgeAfter ||
      (job.releaseAfter !== null && now < job.releaseAfter) || !Number.isSafeInteger(now + DELETION_FENCE_MS))
    throw new Error('Invalid or premature guest deletion job.')
  await requirePurgingGuest(config, job)
  if (job.accountKind === 'registered') {
    if (!job.linkSubject) throw new Error('Missing linked deletion subject.')
    if (job.linkProvider === 'email') await retireEmailBinding(config, job.linkSubject, job.userId)
    else await retireGoogleBinding(config, job.linkSubject, job.userId)
  }
  const checkpoint = job.accountKind === 'registered'
    ? await purgeAccountData(config, job.userId, job.checkpoint, true, 'registered')
    : await purgeAccountData(config, job.userId, job.checkpoint, true)
  const { _etag, checkpoint: _previous, ...value } = job
  const item = jobItem(config, job)
  const options = { accessCondition: { type: 'IfMatch' as const, condition: _etag } }
  if (checkpoint) {
    await withCosmosRetry(() => item.replace({ ...value, checkpoint, failures: 0, nextAttempt: now }, options))
  } else if (job.releaseAfter === null) {
    await withCosmosRetry(() => item.replace({ ...value, releaseAfter: now + DELETION_FENCE_MS,
      nextAttempt: now + DELETION_FENCE_MS, failures: 0 }, options))
  } else if (job.releaseAfter <= now) {
    await withCosmosRetry(() => item.delete(options))
  } else throw new Error('Guest deletion release is premature.')
}

export async function retryGuestDeletion(config: ApiConfig, job: GuestDeletionJob, now: number): Promise<void> {
  if (!validGuestJob(job) || !Number.isSafeInteger(now) || now < 0) throw new Error('Invalid guest deletion job.')
  const { _etag, ...value } = job
  const failures = Math.min(MAX_FAILURES, job.failures + 1)
  const delay = Math.min(MAX_RETRY_MS, RETRY_INTERVAL_MS * RETRY_MULTIPLIER ** (failures - 1))
  await withCosmosRetry(() => jobItem(config, job).replace({ ...value, failures, nextAttempt: now + delay },
    { accessCondition: { type: 'IfMatch', condition: _etag } }))
}
