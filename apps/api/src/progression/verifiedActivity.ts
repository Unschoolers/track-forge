import { HTTP_STATUS } from '../http/httpStatus.js'
import { isCarId } from '../../../../src/domain/carId.js'
import { createHash } from 'node:crypto'
import type { ActivitySummary } from './activityDaily.js'
import { QUEST_KINDS, periodIds, type QuestEvent } from '../../../../src/domain/progression/quests.js'
import { HttpError } from '../http/http.js'

/** Internal verifier output, not an HTTP DTO. IDs must originate from the
 * authoritative race session or published track revision, not a new client UUID. */
export interface VerifiedActivity {
  readonly id: string
  readonly occurredAt: number
  readonly event: QuestEvent
}
export interface ActivityReceipt {
  readonly id: string
  readonly userId: string
  readonly kind: 'activity-receipt'
  readonly fingerprint: string
  readonly occurredAt: number
  readonly summary?: ActivitySummary
}

function raceSummary(event: Extract<QuestEvent, { kind: 'race' }>): ActivitySummary {
  if (event.car !== undefined && !isCarId(event.car)) throw new Error('Invalid verified car.')
  if (!event.activities.includes('finish')) return { kind: 'win-only' }
  return event.car ? { kind: 'finish', car: event.car } : { kind: 'finish' }
}

export function activityReceipt(userId: string, activity: VerifiedActivity, now: number, casual = false): ActivityReceipt {
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(activity.id) || !Number.isSafeInteger(activity.occurredAt) ||
      activity.occurredAt < 0 || activity.occurredAt > now) throw new Error('Invalid verified activity identity or time.')
  const event = activity.event
  let canonical: unknown
  let summary: ActivitySummary
  if (event.kind === 'build') {
    if (typeof event.trackId !== 'string' || !event.trackId || event.trackId.length > 128) throw new Error('Invalid verified track.')
    canonical = ['build', event.trackId]
    summary = { kind: 'build' }
  } else if (event.kind === 'race') {
    if (!Array.isArray(event.activities) || (!event.activities.includes('finish') && !(casual && event.activities.length === 1 && event.activities[0] === 'win')) ||
        event.activities.some(kind => !QUEST_KINDS.some(candidate => candidate === kind && candidate !== 'build'))) {
      throw new Error('Invalid verified race activities.')
    }
    summary = raceSummary(event)
    canonical = ['race', [...new Set(event.activities)].sort(), ...(event.car === undefined ? [] : [event.car])]
  } else throw new Error('Invalid verified activity kind.')
  return { id: `activity:${createHash('sha256').update(activity.id).digest('hex')}`, userId,
    kind: 'activity-receipt', occurredAt: activity.occurredAt, summary,
    fingerprint: createHash('sha256').update(JSON.stringify([activity.occurredAt, canonical])).digest('hex') }
}

export function requireCurrentActivity(activity: VerifiedActivity, now: number): void {
  if (periodIds(activity.occurredAt).daily !== periodIds(now).daily) {
    throw new HttpError(HTTP_STATUS.conflict, 'Verified activity is outside the current UTC day.')
  }
}

/** Client-trusted casual activity, not proof of a real race. Strict shape validation only. */
export function decodeCasualActivity(value: Record<string, unknown>, now: number): VerifiedActivity {
  if (typeof value.id !== 'string' || typeof value.occurredAt !== 'number' ||
      !value.event || typeof value.event !== 'object' || Array.isArray(value.event)) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid casual activity.')
  }
  const event = value.event as Record<string, unknown>
  let activity: VerifiedActivity
  if (event.kind === 'build' && typeof event.trackId === 'string') {
    activity = { id: value.id, occurredAt: value.occurredAt, event: { kind: 'build', trackId: event.trackId } }
  } else if (event.kind === 'race' && (event.car === undefined || isCarId(event.car)) && Array.isArray(event.activities) && event.activities.length <= 4 &&
      event.activities.every(kind => QUEST_KINDS.some(candidate => candidate === kind && candidate !== 'build'))) {
    activity = { id: value.id, occurredAt: value.occurredAt, event: { kind: 'race', activities: event.activities, ...(event.car ? { car: event.car } : {}) } }
  } else throw new HttpError(HTTP_STATUS.badRequest, 'Invalid casual activity.')
  try { activityReceipt('validation', activity, now, true) }
  catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid casual activity.') }
  return activity
}
