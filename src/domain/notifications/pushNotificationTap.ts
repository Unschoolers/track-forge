import { inboxId } from '../progression/inboxChallengeOrigin.js'
import { isSeasonId } from '../progression/seasonDefinition.js'
import { isWeeklyCupId } from '../race/weeklyEvents.js'
import { isPushNotificationEventType, type PushNotificationEventType } from './pushNotificationContract.js'

export type PushNotificationTap = {
  readonly type: PushNotificationEventType | 'manual'
  readonly targetId?: string
  readonly recipientId?: string
}

export type InboxNotificationTarget = {
  readonly kind: 'track-challenge' | 'friend-request'
  readonly id: string
}

const OWNER_LIMIT = 256

function validTarget(type: PushNotificationTap['type'], value: unknown): value is string {
  if (type === 'challenge.received' || type === 'friend_request.received') return inboxId(value)
  if (type === 'season.started') return isSeasonId(value)
  if (type === 'cup.started' || type === 'cup.ending') {
    return typeof value === 'string' && isWeeklyCupId(Number(value)) && String(Number(value)) === value
  }
  return false
}

/** Platform messages supply navigation hints, never authority to access player data. */
export function decodePushNotificationTap(value: unknown): PushNotificationTap | undefined {
  if (!value || typeof value !== 'object' || !('type' in value)) return undefined
  const { type, targetId, recipientId } = value as Record<string, unknown>
  if (type !== 'manual' && !isPushNotificationEventType(type)) return undefined
  if (recipientId !== undefined && (typeof recipientId !== 'string' || !recipientId ||
      recipientId.length > OWNER_LIMIT || recipientId.trim() !== recipientId)) return undefined
  return { type, ...(validTarget(type, targetId) ? { targetId } : {}),
    ...(recipientId ? { recipientId } : {}) }
}
