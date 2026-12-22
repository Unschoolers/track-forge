import {
  PUSH_NOTIFICATION_EVENT_TYPES, type PushNotificationEventType, type PushNotificationRule,
} from '../../../../src/domain/notifications/pushNotificationContract.js'
import type { ItemDefinition } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { defaultPushRule, decodePushRule, notificationJobId, notificationTtl, PUSH_JOB_KIND, type NotificationJob } from './notificationModel.js'

const RULE_KIND = 'push-notification-rule-v1'
const MAX_READY = 4
const MAX_RECENT = 30
const MAX_QUEUED_MANUAL = 30
const container = (config: ApiConfig) => cosmosContainer(config, 'sessions')
const item = (config: ApiConfig, id: string) => container(config).item(id, id)
const ruleId = (type: PushNotificationEventType) => `push-rule:${type}`

async function optionalRead<T extends ItemDefinition>(config: ApiConfig, id: string): Promise<T | undefined> {
  try { return (await withCosmosRetry(() => item(config, id).read<T>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

export async function readPushRule(config: ApiConfig, type: PushNotificationEventType): Promise<PushNotificationRule> {
  const row = await optionalRead<Record<string, unknown> & ItemDefinition>(config, ruleId(type))
  if (!row) return defaultPushRule(type)
  if (row.kind !== RULE_KIND || row.type !== type) throw new Error('Invalid stored notification rule.')
  return decodePushRule(row)
}

export function readPushRules(config: ApiConfig): Promise<PushNotificationRule[]> {
  return Promise.all(PUSH_NOTIFICATION_EVENT_TYPES.map(type => readPushRule(config, type)))
}

export async function writePushRule(config: ApiConfig, rule: PushNotificationRule): Promise<void> {
  await withCosmosRetry(() => container(config).items.upsert({ id: ruleId(rule.type), kind: RULE_KIND, ttl: -1, ...rule }))
}

export async function readNotificationJob(config: ApiConfig, id: string): Promise<NotificationJob | undefined> {
  const row = await optionalRead<NotificationJob>(config, id)
  if (row && (row.kind !== PUSH_JOB_KIND || row.id !== id || !row._etag)) throw new Error('Invalid notification job.')
  return row
}

function requireSameManualJob(existing: NotificationJob, job: NotificationJob): void {
  if (existing.type !== 'manual' || existing.occurredAt !== job.occurredAt ||
      existing.title !== job.title || existing.body !== job.body)
    throw new HttpError(HTTP_STATUS.conflict, 'This notification ID already belongs to another message.')
}

async function admitManualJob(config: ApiConfig, job: NotificationJob): Promise<boolean> {
  const existing = await readNotificationJob(config, job.id)
  if (existing) {
    requireSameManualJob(existing, job)
    return false
  }
  if (job.status === 'skipped') throw new HttpError(HTTP_STATUS.badRequest, 'This notification time has already expired.')
  if ((await queuedManualNotifications(config)).length >= MAX_QUEUED_MANUAL)
    throw new HttpError(HTTP_STATUS.tooManyRequests, 'Too many pending manual announcements. Cancel one before scheduling more.')
  return true
}

/** Stable domain event identities reserve one immutable delivery job, even across timer retries. */
export async function createNotificationJob(config: ApiConfig, job: NotificationJob): Promise<void> {
  if (job.type === 'manual' && !await admitManualJob(config, job)) return
  try { await withCosmosRetry(() => container(config).items.create(job)) }
  catch (error) {
    if (!isConflictError(error)) throw error
    const existing = await readNotificationJob(config, job.id)
    if (!existing) throw new Error('Notification ID reservation unavailable.')
    if (job.type === 'manual') requireSameManualJob(existing, job)
  }
}

export async function replaceNotificationJob(config: ApiConfig, job: NotificationJob, now: number): Promise<NotificationJob | undefined> {
  const { _etag, ...value } = job
  if (!_etag) throw new Error('Missing notification job revision.')
  try {
    const result = await withCosmosRetry(() => item(config, job.id).replace<NotificationJob>({ ...value, ttl: notificationTtl(job.expiresAt, now) },
      { accessCondition: { type: 'IfMatch', condition: _etag } }))
    const next = result.resource
    if (!next?._etag) throw new Error('Notification checkpoint unavailable.')
    return next
  } catch (error) {
    if (isPreconditionFailedError(error) || isNotFoundError(error)) return undefined
    throw error
  }
}

export async function cancelNotificationJob(config: ApiConfig, id: string, now: number): Promise<void> {
  const job = await readNotificationJob(config, notificationJobId('manual', id))
  if (job?.status === 'cancelled') return
  if (!job || job.status !== 'pending') throw new HttpError(HTTP_STATUS.conflict, 'Only pending announcements can be cancelled.')
  if (!await replaceNotificationJob(config, { ...job, status: 'cancelled' }, now))
    throw new HttpError(HTTP_STATUS.conflict, 'Notification changed. Refresh and retry.')
}

export async function readyNotificationJobs(config: ApiConfig, now: number): Promise<NotificationJob[]> {
  const result = await withCosmosRetry(() => container(config).items.query<NotificationJob>({
    query: 'SELECT TOP 4 * FROM c WHERE c.kind = @kind AND (c.status = "pending" OR c.status = "processing") AND c.nextAttempt <= @now ORDER BY c.nextAttempt ASC',
    parameters: [{ name: '@kind', value: PUSH_JOB_KIND }, { name: '@now', value: now }],
  }, { maxItemCount: MAX_READY }).fetchAll())
  return result.resources
}

async function queuedManualNotifications(config: ApiConfig): Promise<NotificationJob[]> {
  const result = await withCosmosRetry(() => container(config).items.query<NotificationJob>({
    query: 'SELECT TOP 30 * FROM c WHERE c.kind = @kind AND c.type = "manual" AND (c.status = "pending" OR c.status = "processing") ORDER BY c.occurredAt ASC',
    parameters: [{ name: '@kind', value: PUSH_JOB_KIND }],
  }, { maxItemCount: MAX_QUEUED_MANUAL }).fetchAll())
  return result.resources
}

/** Pending manual announcements stay visible and cancellable ahead of recent history. */
export async function recentNotificationJobs(config: ApiConfig): Promise<NotificationJob[]> {
  const [queued, recent] = await Promise.all([
    queuedManualNotifications(config),
    withCosmosRetry(() => container(config).items.query<NotificationJob>({
      query: 'SELECT TOP 30 * FROM c WHERE c.kind = @kind ORDER BY c.occurredAt DESC',
      parameters: [{ name: '@kind', value: PUSH_JOB_KIND }],
    }, { maxItemCount: MAX_RECENT }).fetchAll()),
  ])
  const included = new Set(queued.map(job => job.id))
  return [...queued, ...recent.resources.filter(job => !included.has(job.id))]
}
