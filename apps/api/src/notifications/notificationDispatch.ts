import type { NotificationJob } from './notificationModel.js'
import type { PushDevice, PushDevicePage } from './pushDeviceStore.js'
import type { PushDeliveryProvider, PushSendResult } from './fcmProvider.js'
import type { PushNotificationFailureCode } from '../../../../src/domain/notifications/pushNotificationContract.js'

const MINUTE_MS = 60_000
const LEASE_MS = 180_000
const DISPATCH_BUDGET_MS = 20_000
const MAX_SEND_ATTEMPTS = 3
const RETRY_BACKOFF_MULTIPLIER = 2
const MAX_FAILURE_CODES = 5

function withFailureCode(job: NotificationJob, failureCode: PushNotificationFailureCode): NotificationJob {
  const failureCodes = job.failureCodes ?? []
  return { ...job, failureCodes: failureCodes.includes(failureCode)
    ? failureCodes : [...failureCodes, failureCode].slice(-MAX_FAILURE_CODES) }
}

export interface NotificationDispatchPort {
  now(): number
  checkpoint(job: NotificationJob, now: number): Promise<NotificationJob | undefined>
  deviceIds(after: string, audienceAt: number, now: number, recipientId?: string): Promise<PushDevicePage>
  activeDevice(id: string, audienceAt: number, now: number): Promise<PushDevice | undefined>
  removeDevice(device: PushDevice): Promise<void>
}

function expiredJob(job: NotificationJob): NotificationJob {
  return { ...job, status: job.delivered || job.failed ? 'failed' : 'skipped' }
}

function completedJob(job: NotificationJob): NotificationJob {
  return { ...job, status: job.delivered ? 'sent' : job.failed ? 'failed' : 'skipped' }
}

function acquire(job: NotificationJob, now: number): NotificationJob {
  return { ...job, status: 'processing', audienceAt: job.audienceAt ?? now, nextAttempt: now + LEASE_MS }
}

function advance(job: NotificationJob, id: string, now: number, result?: PushSendResult): NotificationJob {
  const failed = result?.type === 'invalid-token' || result?.type === 'retry'
  const failureCode = result?.type === 'invalid-token' ? result.failureCode :
    result?.type === 'retry' ? 'RETRY_EXHAUSTED' : undefined
  const advanced = {
    ...job, cursor: id, attempts: 0, nextAttempt: now + LEASE_MS,
    delivered: job.delivered + (result?.type === 'accepted' ? 1 : 0),
    failed: job.failed + (failed ? 1 : 0),
  }
  return failureCode ? withFailureCode(advanced, failureCode) : advanced
}

async function checkpointResult(
  port: NotificationDispatchPort, job: NotificationJob, id: string, result: PushSendResult | undefined,
): Promise<NotificationJob | undefined> {
  const now = port.now()
  if (result?.type === 'rejected') {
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
  if ((candidate.type === 'challenge.received' || candidate.type === 'friend_request.received') && !candidate.recipientId) {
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
