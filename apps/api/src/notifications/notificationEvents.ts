import type { InvocationContext } from '@azure/functions'
import { logBackendException } from '../infrastructure/backendException.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { gameNotificationJob, notificationJobId, type NotificationEvent } from './notificationModel.js'
import { createNotificationJob, readNotificationJob, readPushRule } from './notificationStore.js'

/** Producers observe authoritative domain transitions; delivery remains isolated from the game operation. */
export async function publishNotificationEvent(config: ApiConfig, event: NotificationEvent): Promise<void> {
  if (await readNotificationJob(config, notificationJobId(event.type, event.id, event.recipientId))) return
  const rule = await readPushRule(config, event.type)
  await createNotificationJob(config, gameNotificationJob(event, rule, Date.now()))
}

export type SocialNotificationPublisher = (event: NotificationEvent & {
  type: 'friend_request.received' | 'challenge.received'
  recipientId: string
}) => Promise<void>

/** Social writes have already committed. Keep delivery failures on the same
 * invocation without failing a successful friend request or challenge. */
export function socialNotificationPublisher(config: ApiConfig, context: InvocationContext): SocialNotificationPublisher {
  return async event => {
    try { await publishNotificationEvent(config, event) }
    catch (cause) {
      const message = event.type === 'challenge.received' ? 'Challenge notification enqueue failed.' : 'Friend notification enqueue failed.'
      logBackendException(context, message, new Error(message, { cause }))
    }
  }
}
