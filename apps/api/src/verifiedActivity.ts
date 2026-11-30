import { createHash } from 'node:crypto'
import { QUEST_KINDS, periodIds, type QuestEvent } from '../../../src/domain/progression/quests.js'
import { HttpError } from './http.js'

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
}

export function activityReceipt(userId: string, activity: VerifiedActivity, now: number): ActivityReceipt {
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(activity.id) || !Number.isSafeInteger(activity.occurredAt) ||
      activity.occurredAt < 0 || activity.occurredAt > now) throw new Error('Invalid verified activity identity or time.')
  const event = activity.event
  let canonical: unknown
  if (event.kind === 'build') {
    if (typeof event.trackId !== 'string' || !event.trackId || event.trackId.length > 128) throw new Error('Invalid verified track.')
    canonical = ['build', event.trackId]
  } else if (event.kind === 'race') {
    if (!Array.isArray(event.activities) || !event.activities.includes('finish') ||
        event.activities.some(kind => !QUEST_KINDS.some(candidate => candidate === kind && candidate !== 'build'))) {
      throw new Error('Invalid verified race activities.')
    }
    canonical = ['race', [...new Set(event.activities)].sort()]
  } else throw new Error('Invalid verified activity kind.')
  return { id: 'activity:' + createHash('sha256').update(activity.id).digest('hex'), userId,
    kind: 'activity-receipt', occurredAt: activity.occurredAt,
    fingerprint: createHash('sha256').update(JSON.stringify([activity.occurredAt, canonical])).digest('hex') }
}

export function requireCurrentActivity(activity: VerifiedActivity, now: number): void {
  if (periodIds(activity.occurredAt).daily !== periodIds(now).daily) {
    throw new HttpError(409, 'Verified activity is outside the current UTC day.')
  }
}
