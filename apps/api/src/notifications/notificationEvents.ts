import type { ApiConfig } from '../infrastructure/config.js'
import { gameNotificationJob, notificationJobId, type NotificationEvent } from './notificationModel.js'
import { createNotificationJob, readNotificationJob, readPushRule } from './notificationStore.js'

/** Producers observe authoritative domain transitions; delivery remains isolated from the game operation. */
export async function publishNotificationEvent(config: ApiConfig, event: NotificationEvent): Promise<void> {
  if (await readNotificationJob(config, notificationJobId(event.type, event.id, event.recipientId))) return
  const rule = await readPushRule(config, event.type)
  await createNotificationJob(config, gameNotificationJob(event, rule, Date.now()))
}

/** Social writes have already committed; a push outage must not turn them into failed requests. */
export async function publishSocialNotification(config: ApiConfig, event: NotificationEvent): Promise<void> {
  try { await publishNotificationEvent(config, event) }
  catch { console.error('Social notification enqueue failed.') }
}
