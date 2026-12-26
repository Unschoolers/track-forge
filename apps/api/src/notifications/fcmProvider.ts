import { JWT } from 'google-auth-library'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'
import { PUSH_NOTIFICATION_FAILURE_CODES, type PushNotificationFailureCode } from '../../../../src/domain/notifications/pushNotificationContract.js'
import type { NotificationJob } from './notificationModel.js'
import type { PushDevice } from './pushDeviceStore.js'

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const MAX_SEND_MS = 10_000
const MS_PER_SECOND = 1000
const FCM_PROJECT = /^[a-z][a-z0-9-]{4,62}$/
const keyPattern = /^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----\s*$/

interface FcmCredentials {
  projectId: string
  email: string
  key: string
}

export type PushSendResult =
  | { readonly type: 'accepted' }
  | { readonly type: 'invalid-token'; readonly failureCode: 'UNREGISTERED' }
  | { readonly type: 'retry' }
  | { readonly type: 'rejected'; readonly failureCode: PushNotificationFailureCode }
export interface PushDeliveryProvider {
  send(device: PushDevice, job: NotificationJob, now: number): Promise<PushSendResult>
}

function readCredentials(raw = process.env.TRACKFORGE_FCM_SERVICE_ACCOUNT_JSON): FcmCredentials | undefined {
  if (!raw) return undefined
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    if (typeof value.project_id === 'string' && FCM_PROJECT.test(value.project_id) &&
        typeof value.client_email === 'string' && value.client_email.endsWith('.gserviceaccount.com') &&
        typeof value.private_key === 'string' && keyPattern.test(value.private_key))
      return { projectId: value.project_id, email: value.client_email, key: value.private_key }
  } catch { /* Malformed secret is never logged. the operator is told it is unconfigured. */ }
  return undefined
}

export function isFcmConfigured(): boolean { return readCredentials() !== undefined }

export function buildFcmMessage(device: PushDevice, job: NotificationJob, now: number) {
  const ttl = Math.max(0, Math.floor((job.deadline - now) / MS_PER_SECOND))
  const data = { title: job.title, body: job.body, eventId: job.id, type: job.type,
    ...(job.recipientId ? { recipientId: job.recipientId } : {}) }
  return {
    token: device.token,
    data,
    ...(device.platform === 'android'
      ? { android: { priority: 'HIGH', ttl: `${ttl}s` } }
      : { webpush: { headers: { TTL: String(ttl) } } }),
  }
}

function errorDetails(payload: unknown): Record<string, unknown> | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const error = (payload as { error?: unknown }).error
  return typeof error === 'object' && error !== null && !Array.isArray(error)
    ? error as Record<string, unknown> : undefined
}

function fcmErrorCode(payload: unknown): string | undefined {
  const details = errorDetails(payload)?.details
  if (!Array.isArray(details)) return undefined
  for (const detail of details) {
    if (typeof detail === 'object' && detail !== null &&
        detail['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' &&
        typeof detail.errorCode === 'string') return detail.errorCode
  }
  return undefined
}

function knownFailureCode(value: unknown): PushNotificationFailureCode | undefined {
  return typeof value === 'string' && PUSH_NOTIFICATION_FAILURE_CODES.some(code => code === value)
    ? value as PushNotificationFailureCode : undefined
}

export function classifyFcmResponse(status: number, payload?: unknown): PushSendResult {
  if (isHttpSuccess(status)) return { type: 'accepted' }
  if (fcmErrorCode(payload) === 'UNREGISTERED') return { type: 'invalid-token', failureCode: 'UNREGISTERED' }
  if (status === HTTP_STATUS.requestTimeout || status === HTTP_STATUS.tooManyRequests || status >= HTTP_STATUS.internalServerError)
    return { type: 'retry' }
  const error = errorDetails(payload)
  const failureCode = knownFailureCode(error?.status) ?? knownFailureCode(fcmErrorCode(payload)) ?? 'FCM_REJECTED'
  return { type: 'rejected', failureCode }
}

async function sendFcm(projectId: string, accessToken: string, device: PushDevice, job: NotificationJob, now: number): Promise<PushSendResult> {
  try {
    const reply = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: buildFcmMessage(device, job, now) }),
      signal: AbortSignal.timeout(MAX_SEND_MS),
    })
    const payload: unknown = reply.ok ? undefined : await reply.json().catch(() => undefined)
    return classifyFcmResponse(reply.status, payload)
  } catch {
    // Transport exceptions may contain sensitive request details. Persist retry state instead.
    return { type: 'retry' }
  }
}

/** Authorize once for a bounded dispatch pass; authentication failures never expose service account details. */
export async function configuredFcmProvider(): Promise<PushDeliveryProvider | undefined> {
  const credentials = readCredentials()
  if (!credentials) return undefined
  let access: string | null | undefined
  try {
    const client = new JWT({ email: credentials.email, key: credentials.key, scopes: [FCM_SCOPE] })
    access = (await client.getAccessToken()).token
  } catch { throw new Error('FCM authorization unavailable.') }
  if (!access) throw new Error('FCM authorization unavailable.')
  const accessToken = access
  return { send: (device, job, now) => sendFcm(credentials.projectId, accessToken, device, job, now) }
}
