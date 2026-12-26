import { createHash } from 'node:crypto'
import {
  isPushNotificationEventType, isPushNotificationTemplate, renderPushNotificationTemplate, sanitizePushNotificationFailureCodes,
  PUSH_NOTIFICATION_TITLE_LIMIT, PUSH_NOTIFICATION_BODY_LIMIT, PUSH_NOTIFICATION_MAX_SCHEDULE_MS,
  PUSH_NOTIFICATION_START_WINDOW_MS, PUSH_NOTIFICATION_ENDING_LEAD_MS,
  type PushNotificationEventType, type PushNotificationRecent, type PushNotificationRule,
  type PushNotificationCommand, type PushNotificationStatus, type PushNotificationFailureCode,
} from '../../../../src/domain/notifications/pushNotificationContract.js'
import { FRIEND_REQUEST_MS } from '../../../../src/domain/progression/friends.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export const PUSH_JOB_KIND = 'push-notification-job-v1'
const DAY_MS = 86_400_000
const HISTORY_DAYS = 90
const HISTORY_MS = HISTORY_DAYS * DAY_MS
const MS_PER_SECOND = 1000
const MAX_EVENT_ID_LENGTH = 160
const EXTERNAL_ID = /^[a-zA-Z0-9:_-]+$/

export interface NotificationEvent {
  id: string
  type: PushNotificationEventType
  occurredAt: number
  recipientId?: string
  variables: Record<string, string>
}

export interface NotificationJob {
  id: string
  externalId: string
  kind: typeof PUSH_JOB_KIND
  type: PushNotificationEventType | 'manual'
  occurredAt: number
  deadline: number
  expiresAt: number
  title: string
  body: string
  status: PushNotificationStatus
  nextAttempt: number
  recipientId?: string
  audienceAt?: number
  cursor: string
  attempts: number
  delivered: number
  failed: number
  failureCodes?: PushNotificationFailureCode[]
  ttl: number
  _etag?: string
}

type Copy = { title: string; body: string }

const defaults: Record<PushNotificationEventType, Copy> = {
  'cup.started': { title: 'A new Cup is live!', body: '{{name}} has started. Ready to race?' },
  'cup.ending': { title: 'Last chance to race!', body: '{{name}} is ending soon.' },
  'challenge.received': { title: 'New challenge!', body: 'Open Wheeligans to race.' },
  'friend_request.received': { title: 'New friend request', body: 'Open Wheeligans to view your requests.' },
  'season.started': { title: 'A new season is here!', body: '{{name}} has started. Check out the rewards.' },
}

export function defaultPushRule(type: PushNotificationEventType): PushNotificationRule {
  return { type, enabled: type === 'challenge.received' || type === 'friend_request.received', ...defaults[type] }
}

function badRequest(message: string): never {
  throw new HttpError(HTTP_STATUS.badRequest, message)
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return badRequest('Invalid notification command.')
  return value as Record<string, unknown>
}

function copy(value: Record<string, unknown>): Copy {
  const { title, body } = value
  if (typeof title !== 'string' || !title.trim() || title.trim().length > PUSH_NOTIFICATION_TITLE_LIMIT ||
      typeof body !== 'string' || !body.trim() || body.trim().length > PUSH_NOTIFICATION_BODY_LIMIT)
    return badRequest('Enter a title (100 characters) and body (1000 characters).')
  return { title: title.trim(), body: body.trim() }
}

export function decodePushRule(value: unknown): PushNotificationRule {
  const row = object(value)
  const text = copy(row)
  if (!isPushNotificationEventType(row.type) || typeof row.enabled !== 'boolean' ||
      !isPushNotificationTemplate(text.title) || !isPushNotificationTemplate(text.body))
    return badRequest('Invalid notification event rule or template variable.')
  return { type: row.type, enabled: row.enabled, ...text }
}

function externalId(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_EVENT_ID_LENGTH || !EXTERNAL_ID.test(value))
    return badRequest('Invalid notification ID.')
  return value
}

function scheduledAt(value: unknown, now: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 ||
      value > now + PUSH_NOTIFICATION_MAX_SCHEDULE_MS) return badRequest('Choose a valid notification time no more than 90 days ahead.')
  return value
}

export function decodePushCommand(value: unknown, now: number): PushNotificationCommand {
  const row = object(value)
  switch (row.action) {
    case 'save-rule': return { action: row.action, rule: decodePushRule(row.rule) }
    case 'schedule': return { action: row.action, id: externalId(row.id), ...copy(row), scheduledAt: scheduledAt(row.scheduledAt, now) }
    case 'cancel': return { action: row.action, id: externalId(row.id) }
    default: return badRequest('Unknown notification command.')
  }
}

export function notificationJobId(type: NotificationJob['type'], id: string, recipientId?: string): string {
  return `push-event:${createHash('sha256').update(JSON.stringify([type, id, recipientId ?? null])).digest('hex')}`
}

export function notificationTtl(expiresAt: number, now: number): number {
  return Math.max(1, Math.ceil((expiresAt - now) / MS_PER_SECOND))
}

type JobSource = { type: NotificationJob['type']; uid: string; occurredAt: number; deadline: number; recipientId?: string }

function newJob(source: JobSource, text: Copy, now: number, enabled = true): NotificationJob {
  const { type, uid, occurredAt, deadline, recipientId } = source
  const expiresAt = occurredAt + HISTORY_MS
  return {
    id: notificationJobId(type, externalId(uid), recipientId), externalId: uid, kind: PUSH_JOB_KIND, type, occurredAt,
    deadline, expiresAt, ...text, status: enabled && now < deadline ? 'pending' : 'skipped',
    nextAttempt: occurredAt, cursor: '', attempts: 0, delivered: 0, failed: 0, ttl: notificationTtl(expiresAt, now),
    ...(recipientId ? { recipientId } : {}),
  }
}

export function manualNotificationJob(command: Extract<PushNotificationCommand, { action: 'schedule' }>, now: number): NotificationJob {
  return newJob({ type: 'manual', uid: command.id, occurredAt: command.scheduledAt, deadline: command.scheduledAt + DAY_MS },
    { title: command.title, body: command.body }, now)
}

function gameEventDeadline(event: NotificationEvent): number {
  if (event.type === 'friend_request.received') return event.occurredAt + FRIEND_REQUEST_MS
  if (event.type === 'challenge.received') return event.occurredAt + INBOX_RETENTION_MS
  if (event.type !== 'cup.ending') return event.occurredAt + PUSH_NOTIFICATION_START_WINDOW_MS
  const end = Date.parse(event.variables.endsAt ?? '')
  if (!Number.isFinite(end)) throw new Error('Cup ending event has no valid end time.')
  return Math.min(end, event.occurredAt + PUSH_NOTIFICATION_ENDING_LEAD_MS)
}

export function gameNotificationJob(event: NotificationEvent, rule: PushNotificationRule, now: number): NotificationJob {
  if (event.type !== rule.type || !Number.isSafeInteger(event.occurredAt) || event.occurredAt < 0)
    throw new Error('Invalid notification event.')
  const title = renderPushNotificationTemplate(rule.title, event.variables).trim().slice(0, PUSH_NOTIFICATION_TITLE_LIMIT)
  const body = renderPushNotificationTemplate(rule.body, event.variables).trim().slice(0, PUSH_NOTIFICATION_BODY_LIMIT)
  if (rule.enabled && (!title || !body)) throw new Error('Notification template rendered empty.')
  const social = event.type === 'challenge.received' || event.type === 'friend_request.received'
  if (social && !event.recipientId) throw new Error('Social notification requires a recipient.')
  const job = newJob({ type: event.type, uid: event.id, occurredAt: event.occurredAt, deadline: gameEventDeadline(event),
    ...(event.recipientId ? { recipientId: event.recipientId } : {}) },
    { title, body }, now, rule.enabled)
  return social ? { ...job, recipientId: event.recipientId } : job
}

export function publicNotificationJob(job: NotificationJob): PushNotificationRecent {
  const failureCodes = sanitizePushNotificationFailureCodes(job.failureCodes)
  return {
    id: job.externalId, type: job.type, status: job.status, occurredAt: job.occurredAt,
    title: job.title, body: job.body, delivered: job.delivered, failed: job.failed,
    ...(failureCodes.length ? { failureCodes } : {}),
  }
}
