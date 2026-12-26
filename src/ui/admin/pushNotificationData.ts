import {
  isPushNotificationEventType, isPushNotificationStatus, PUSH_NOTIFICATION_EVENT_TYPES, sanitizePushNotificationFailureCodes,
  type PushNotificationOverview, type PushNotificationRecent, type PushNotificationRule,
} from '@/domain/notifications/pushNotificationContract'

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid push notification data.')
  return value as Record<string, unknown>
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function decodeRule(value: unknown): PushNotificationRule {
  const { type, enabled, title, body } = record(value)
  if (!isPushNotificationEventType(type) || typeof enabled !== 'boolean' || typeof title !== 'string' || typeof body !== 'string')
    throw new Error('Invalid push notification rule.')
  return { type, enabled, title, body }
}

function decodeRecent(value: unknown): PushNotificationRecent {
  const { id, type, status, occurredAt, title, body, delivered, failed, failureCodes: reasons } = record(value)
  if (typeof id !== 'string' || !id || (type !== 'manual' && !isPushNotificationEventType(type)) ||
      !isPushNotificationStatus(status) || !count(occurredAt) || typeof title !== 'string' || typeof body !== 'string' ||
      (delivered !== undefined && !count(delivered)) || (failed !== undefined && !count(failed)))
    throw new Error('Invalid push delivery record.')
  const failureCodes = sanitizePushNotificationFailureCodes(reasons)
  return { id, type, status, occurredAt, title, body, ...(delivered === undefined ? {} : { delivered }),
    ...(failed === undefined ? {} : { failed }), ...(failureCodes.length ? { failureCodes } : {}) }
}

export function decodePushNotificationOverview(value: unknown): PushNotificationOverview {
  const { providerConfigured, rules, recent } = record(value)
  if (typeof providerConfigured !== 'boolean' || !Array.isArray(rules) || !Array.isArray(recent))
    throw new Error('Invalid push notification overview.')
  const decodedRules = rules.map(decodeRule)
  if (decodedRules.length !== PUSH_NOTIFICATION_EVENT_TYPES.length ||
      new Set(decodedRules.map(rule => rule.type)).size !== PUSH_NOTIFICATION_EVENT_TYPES.length)
    throw new Error('Incomplete or duplicated push notification rules.')
  return { providerConfigured, rules: decodedRules, recent: recent.map(decodeRecent) }
}
