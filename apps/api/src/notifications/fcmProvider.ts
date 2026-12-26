import { JWT } from 'google-auth-library'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'
import { isPushNotificationFailureCode, type PushNotificationFailureCode } from '../../../../src/domain/notifications/pushNotificationContract.js'
import type { NotificationJob } from './notificationModel.js'
import { notificationTargetId } from './notificationTargetId.js'
import type { PushDevice } from './pushDeviceStore.js'

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const MAX_SEND_MS = 10_000
const MS_PER_SECOND = 1000
const MAX_FCM_TTL_SECONDS = 2_419_200 // FCM limits Android and Web delivery to 28 days.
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
  | { readonly type: 'retry'; readonly failureCode: PushNotificationFailureCode }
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
  const ttl = Math.min(MAX_FCM_TTL_SECONDS, Math.max(0, Math.floor((job.deadline - now) / MS_PER_SECOND)))
  const targetId = notificationTargetId(job)
  const data = { title: job.title, body: job.body, eventId: job.id, type: job.type,
    ...(job.recipientId ? { recipientId: job.recipientId } : {}),
    ...(targetId ? { targetId } : {}) }
  return {
    token: device.token,
    data,
    ...(device.platform === 'android'
      ? { android: { priority: 'HIGH', ttl: `${ttl}s` } }
      : { webpush: { headers: { TTL: String(ttl) } } }),
  }
}

function errorDetails(payload: unknown): object | undefined {
  if (typeof payload !== 'object' || payload === null || !('error' in payload)) return undefined
  const error = payload.error
  return typeof error === 'object' && error !== null && !Array.isArray(error) ? error : undefined
}

function fcmErrorCode(error: object | undefined): PushNotificationFailureCode | undefined {
  if (!error || !('details' in error) || !Array.isArray(error.details)) return undefined
  const details: unknown[] = error.details
  for (const detail of details) {
    if (typeof detail === 'object' && detail !== null &&
        '@type' in detail && detail['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' &&
        'errorCode' in detail && isPushNotificationFailureCode(detail.errorCode)) return detail.errorCode
  }
  return undefined
}

function generalErrorCode(error: object | undefined): PushNotificationFailureCode | undefined {
  return error && 'status' in error && isPushNotificationFailureCode(error.status) ? error.status : undefined
}

function retryFailureCode(status: number): PushNotificationFailureCode {
  switch (status) {
    case HTTP_STATUS.requestTimeout: return 'REQUEST_TIMEOUT'
    case HTTP_STATUS.tooManyRequests: return 'QUOTA_EXCEEDED'
    case HTTP_STATUS.internalServerError: return 'INTERNAL'
    case HTTP_STATUS.serviceUnavailable: return 'UNAVAILABLE'
    default: return 'HTTP_SERVER_ERROR'
  }
}

export function classifyFcmResponse(status: number, payload?: unknown): PushSendResult {
  if (isHttpSuccess(status)) return { type: 'accepted' }
  const error = errorDetails(payload)
  const specificCode = fcmErrorCode(error)
  if (specificCode === 'UNREGISTERED') return { type: 'invalid-token', failureCode: 'UNREGISTERED' }
  const failureCode = specificCode ?? generalErrorCode(error)
  if (status === HTTP_STATUS.requestTimeout || status === HTTP_STATUS.tooManyRequests || status >= HTTP_STATUS.internalServerError)
    return { type: 'retry', failureCode: failureCode ?? retryFailureCode(status) }
  return { type: 'rejected', failureCode: failureCode ?? 'FCM_REJECTED' }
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
  } catch (error) {
    // Transport exceptions may contain sensitive request details. Persist only a safe code.
    const failureCode = error instanceof DOMException && error.name === 'TimeoutError' ? 'REQUEST_TIMEOUT' : 'TRANSPORT_ERROR'
    return { type: 'retry', failureCode }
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
