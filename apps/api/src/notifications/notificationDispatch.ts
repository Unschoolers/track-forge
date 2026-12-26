import type { NotificationJob } from './notificationModel.js'
import type { PushDevice, PushDevicePage } from './pushDeviceStore.js'
import type { PushDeliveryProvider, PushSendResult } from './fcmProvider.js'
import { MAX_PUSH_NOTIFICATION_FAILURE_CODES, sanitizePushNotificationFailureCodes, type PushNotificationFailureCode } from '../../../../src/domain/notifications/pushNotificationContract.js'

const MINUTE_MS = 60_000
const LEASE_MS = 180_000
const DISPATCH_BUDGET_MS = 20_000
const MAX_SEND_ATTEMPTS = 3
const RETRY_BACKOFF_MULTIPLIER = 2

function withFailureCode(job: NotificationJob, failureCode: PushNotificationFailureCode): NotificationJob {
  const previous = sanitizePushNotificationFailureCodes(job.failureCodes)
  const failureCodes = [...previous.filter(code => code !== failureCode), failureCode].slice(-MAX_PUSH_NOTIFICATION_FAILURE_CODES)
  return { ...job, failureCodes }
}

export interface NotificationDispatchPort {
  now(): number
  checkpoint(job: NotificationJob, now: number): Promise<NotificationJob | undefined>
  deviceIds(after: string, audienceAt: number, now: number, recipientId?: string): Promise<PushDevicePage>
  activeDevice(id: string, audienceAt: number, now: number): Promise<PushDevice | undefined>
  removeDevice(device: PushDevice): Promise<void>
}

function isSocialJob(job: NotificationJob): boolean {
  return job.type === 'challenge.received' || job.type === 'friend_request.received'
}

function canContinueAfterRejection(job: NotificationJob, code: PushNotificationFailureCode): boolean {
  // For private delivery, another installation may use valid credentials or a different platform.
  return isSocialJob(job) && (code === 'SENDER_ID_MISMATCH' || code === 'THIRD_PARTY_AUTH_ERROR' || code === 'THIRD_PARTY_PERMISSION_DENIED')
}

function expiredJob(job: NotificationJob): NotificationJob {
  return withFailureCode({ ...job, status: job.delivered || job.failed ? 'failed' : 'skipped' }, 'JOB_EXPIRED')
}

function completedJob(job: NotificationJob): NotificationJob {
  if (job.delivered) return { ...job, status: 'sent' }
  if (job.failed) return { ...job, status: 'failed' }
  const skipped: NotificationJob = { ...job, status: 'skipped' }
  return isSocialJob(job) ? withFailureCode(skipped, 'NO_ELIGIBLE_DEVICES') : skipped
}

function acquire(job: NotificationJob, now: number): NotificationJob {
  return { ...job, status: 'processing', audienceAt: job.audienceAt ?? now, nextAttempt: now + LEASE_MS }
}

function advance(job: NotificationJob, id: string, now: number, result?: PushSendResult): NotificationJob {
  const failed = result !== undefined && result.type !== 'accepted'
  const advanced = {
    ...job, cursor: id, attempts: 0, nextAttempt: now + LEASE_MS,
    delivered: job.delivered + (result?.type === 'accepted' ? 1 : 0),
    failed: job.failed + (failed ? 1 : 0),
  }
  if (result?.type === 'retry')
    return withFailureCode(withFailureCode(advanced, result.failureCode), 'RETRY_EXHAUSTED')
  return result && result.type !== 'accepted' ? withFailureCode(advanced, result.failureCode) : advanced
}

async function checkpointResult(
  port: NotificationDispatchPort, job: NotificationJob, id: string, result: PushSendResult | undefined,
): Promise<NotificationJob | undefined> {
  const now = port.now()
  if (result?.type === 'rejected' && !canContinueAfterRejection(job, result.failureCode)) {
    await port.checkpoint(withFailureCode({ ...job, status: 'failed', failed: job.failed + 1 }, result.failureCode), now)
    return undefined
  }
  if (result?.type === 'retry' && job.attempts + 1 < MAX_SEND_ATTEMPTS) {
    const attempts = job.attempts + 1
    await port.checkpoint({ ...job, attempts, nextAttempt: now + MINUTE_MS * RETRY_BACKOFF_MULTIPLIER ** (attempts - 1) }, now)
    return undefined
  }
  return port.checkpoint(advance(job, id, now, result), now)
}

async function processDevice(
  port: NotificationDispatchPort, provider: PushDeliveryProvider, job: NotificationJob, id: string,
): Promise<NotificationJob | undefined> {
  const now = port.now()
  if (now >= job.deadline) {
    await port.checkpoint(expiredJob(job), now)
    return undefined
  }
  const device = await port.activeDevice(id, job.audienceAt ?? now, now)
  const sendAt = port.now()
  if (sendAt >= job.deadline) {
    await port.checkpoint(expiredJob(job), sendAt)
    return undefined
  }
  const eligible = device && (job.recipientId === undefined || device.userId === job.recipientId)
  const result = eligible ? await provider.send(device, job, sendAt) : undefined
  if (device && result?.type === 'invalid-token') await port.removeDevice(device)
  return checkpointResult(port, job, id, result)
}

async function dispatchClaimed(
  port: NotificationDispatchPort, provider: PushDeliveryProvider, claim: NotificationJob, started: number,
): Promise<void> {
  const { ids, hasMore } = await port.deviceIds(claim.cursor, claim.audienceAt ?? started, started, claim.recipientId)
  let job = claim
  for (const id of ids) {
    if (port.now() - started >= DISPATCH_BUDGET_MS) break
    const next = await processDevice(port, provider, job, id)
    if (!next) return // Retry scheduled, terminal provider rejection, or CAS lease lost.
    job = next
  }
  const now = port.now()
  const pageCompleted = !ids.length || job.cursor === ids.at(-1)
  const next = pageCompleted && !hasMore ? completedJob(job) : { ...job, nextAttempt: now }
  await port.checkpoint(next, now)
}

/** Durable checkpoints advance only after FCM accepts/rejects a device. A crash
 * between acceptance and checkpoint can retry that device; the stable event ID
 * enables client-side coalescing. No service can promise exactly-once display. */
export async function dispatchNotificationJob(
  port: NotificationDispatchPort, provider: PushDeliveryProvider | undefined, candidate: NotificationJob,
): Promise<void> {
  const now = port.now()
  if (isSocialJob(candidate) && !candidate.recipientId) {
    await port.checkpoint(withFailureCode({ ...candidate, status: 'failed' }, 'MISSING_RECIPIENT'), now)
    return
  }
  if ((candidate.status !== 'pending' && candidate.status !== 'processing') || candidate.nextAttempt > now) return
  if (now >= candidate.deadline) {
    await port.checkpoint(expiredJob(candidate), now)
    return
  }
  if (!provider) return
  const claim = await port.checkpoint(acquire(candidate, now), now)
  if (claim) await dispatchClaimed(port, provider, claim, now)
}
