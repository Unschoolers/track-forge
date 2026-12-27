/** Event names and admin wire contract shared by the API and the owner console. */
export const PUSH_NOTIFICATION_EVENT_TYPES = ['cup.started', 'cup.ending', 'season.started', 'challenge.received', 'friend_request.received'] as const
export type PushNotificationEventType = typeof PUSH_NOTIFICATION_EVENT_TYPES[number]

export const PUSH_NOTIFICATION_TEMPLATE_VARIABLES = ['name', 'startsAt', 'endsAt'] as const
export type PushNotificationTemplateVariable = typeof PUSH_NOTIFICATION_TEMPLATE_VARIABLES[number]

export const PUSH_NOTIFICATION_TITLE_LIMIT = 100
export const PUSH_NOTIFICATION_BODY_LIMIT = 1000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
export const PUSH_NOTIFICATION_START_WINDOW_MS = HOUR_MS
export const PUSH_NOTIFICATION_ENDING_LEAD_MS = DAY_MS
const MAX_SCHEDULE_DAYS = 90
export const PUSH_NOTIFICATION_MAX_SCHEDULE_MS = MAX_SCHEDULE_DAYS * DAY_MS

export interface PushNotificationRule {
  type: PushNotificationEventType
  enabled: boolean
  title: string
  body: string
}

export const PUSH_NOTIFICATION_STATUSES = ['pending', 'processing', 'sent', 'failed', 'cancelled', 'skipped'] as const
export type PushNotificationStatus = typeof PUSH_NOTIFICATION_STATUSES[number]

export const PUSH_NOTIFICATION_FAILURE_CODES = [
  'UNREGISTERED', 'INVALID_ARGUMENT', 'SENDER_ID_MISMATCH', 'UNAUTHENTICATED', 'PERMISSION_DENIED',
  'NOT_FOUND', 'RESOURCE_EXHAUSTED', 'UNAVAILABLE', 'INTERNAL', 'THIRD_PARTY_AUTH_ERROR',
  'QUOTA_EXCEEDED', 'THIRD_PARTY_PERMISSION_DENIED', 'TRANSPORT_ERROR', 'REQUEST_TIMEOUT', 'HTTP_SERVER_ERROR',
  'FCM_REJECTED', 'RETRY_EXHAUSTED', 'MISSING_RECIPIENT', 'NO_ELIGIBLE_DEVICES', 'JOB_EXPIRED',
] as const
export type PushNotificationFailureCode = typeof PUSH_NOTIFICATION_FAILURE_CODES[number]

export const MAX_PUSH_NOTIFICATION_FAILURE_CODES = 5

export function isPushNotificationFailureCode(value: unknown): value is PushNotificationFailureCode {
  return PUSH_NOTIFICATION_FAILURE_CODES.some(code => code === value)
}

/** Diagnostics are optional: accept only bounded, distinct, known codes. */
export function sanitizePushNotificationFailureCodes(value: unknown): PushNotificationFailureCode[] {
  if (!Array.isArray(value)) return []
  const codes = new Set<PushNotificationFailureCode>()
  for (const code of value) {
    if (isPushNotificationFailureCode(code)) codes.add(code)
    if (codes.size >= MAX_PUSH_NOTIFICATION_FAILURE_CODES) break
  }
  return [...codes]
}

export interface PushNotificationRecent {
  id: string
  type: PushNotificationEventType | 'manual'
  status: PushNotificationStatus
  occurredAt: number
  title: string
  body: string
  delivered?: number
  failed?: number
  failureCodes?: PushNotificationFailureCode[]
}

export interface PushNotificationOverview {
  providerConfigured: boolean
  rules: PushNotificationRule[]
  recent: PushNotificationRecent[]
}

export type PushNotificationCommand =
  | { action: 'save-rule'; rule: PushNotificationRule }
  | { action: 'schedule'; id: string; title: string; body: string; scheduledAt: number }
  | { action: 'cancel'; id: string }

const PLACEHOLDER = new RegExp(`\\{\\{(${PUSH_NOTIFICATION_TEMPLATE_VARIABLES.join('|')})\\}\\}`, 'gu')

export function isPushNotificationEventType(value: unknown): value is PushNotificationEventType {
  return PUSH_NOTIFICATION_EVENT_TYPES.some(type => type === value)
}

export function isPushNotificationStatus(value: unknown): value is PushNotificationStatus {
  return PUSH_NOTIFICATION_STATUSES.some(status => status === value)
}

export function isPushNotificationTemplate(template: string): boolean {
  const remaining = template.replace(PLACEHOLDER, '')
  return !remaining.includes('{{') && !remaining.includes('}}')
}

export function renderPushNotificationTemplate(template: string, variables: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_placeholder, variable: string) => variables[variable] ?? '')
}

/** Automated rules retain their configured copy; challenge identity is always visible first. */
export function renderPushNotificationCopy(type: PushNotificationEventType | 'manual', copy: { title: string; body: string },
  variables: Record<string, string>): { title: string; body: string } {
  const render = (value: string) => (type === 'manual' ? value : renderPushNotificationTemplate(value, variables)).trim()
  const title = render(copy.title)
  const body = render(copy.body)
  if (type === 'challenge.received') {
    const { playerName, trackName } = variables
    if (!playerName || !trackName) throw new Error('Challenge notification requires player and track names.')
    return { title: `${playerName}: ${title}`.slice(0, PUSH_NOTIFICATION_TITLE_LIMIT),
      body: `Track: ${trackName.replace(/\s+/gu, ' ')}\n${body}`.slice(0, PUSH_NOTIFICATION_BODY_LIMIT) }
  }
  return { title: title.slice(0, PUSH_NOTIFICATION_TITLE_LIMIT), body: body.slice(0, PUSH_NOTIFICATION_BODY_LIMIT) }
}
