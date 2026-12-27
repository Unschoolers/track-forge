import { afterEach, expect, it, vi } from 'vitest'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/weeklyEvents.js'
import { buildFcmMessage, classifyFcmResponse, configuredFcmProvider, isFcmConfigured } from '../../src/notifications/fcmProvider.js'
import { defaultPushRule, gameNotificationJob, manualNotificationJob, type NotificationEvent } from '../../src/notifications/notificationModel.js'
import { decodePushDevice, type PushDevice } from '../../src/notifications/pushDeviceStore.js'
import { pushDeviceId } from '../../src/notifications/pushDeviceIdentity.js'

const challengeVariables = { playerName: 'Racer', trackName: 'Harbor District' }
const now = Date.parse('2026-12-22T12:00:00Z')
const job = manualNotificationJob({ action: 'schedule', id: 'test-123', title: 'Race!', body: 'A Cup is ready', scheduledAt: now }, now)
const device: PushDevice = {
  id: pushDeviceId('sample-token'), kind: 'push-device-v1', userId: '1234', platform: 'android',
  token: 'sample-token', registeredAt: now, expiresAt: now + 1000, ttl: 1,
}

vi.mock('google-auth-library', () => ({
  JWT: class { async getAccessToken() { return { token: 'mock-access-token' } } },
}))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function fcmError(status: string, errorCode: string) {
  return { error: { status, details: [
    { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode },
  ] } }
}

it('sends data-only notifications on both platforms so the local opt-in gate runs', () => {
  const data = { title: job.title, body: job.body, eventId: job.id, type: 'manual' }
  expect(buildFcmMessage(device, job, job.deadline - 5000)).toEqual({
    token: device.token, data, android: { priority: 'HIGH', ttl: '5s' },
  })
  expect(buildFcmMessage({ ...device, platform: 'web' }, job, job.deadline - 5000)).toEqual({
    token: device.token, data, webpush: { headers: { TTL: '5' } },
  })
})

it('includes the recipient in private FCM data and keeps public data recipient-free', () => {
  const event: NotificationEvent = {
    id: 'friendship-1', type: 'challenge.received', occurredAt: now, recipientId: '1234', variables: challengeVariables,
  }
  const privateJob = gameNotificationJob(event, defaultPushRule(event.type), now)
  const expected = { recipientId: '1234', type: 'challenge.received',
    title: 'Racer: New challenge!', body: 'Track: Harbor District\nOpen Wheeligans to race.' }
  expect(buildFcmMessage(device, privateJob, now).data).toMatchObject(expected)
  expect(buildFcmMessage({ ...device, platform: 'web' }, privateJob, now).data).toMatchObject(expected)
  expect(buildFcmMessage(device, privateJob, now).data).not.toHaveProperty('targetId')
  expect(buildFcmMessage(device, job, now).data).not.toHaveProperty('recipientId')
})

it.each([
  {
    type: 'challenge.received', id: 'a'.repeat(64),
    targetId: '1797940800000:3faa9a98be6ce0167aa7bbd4066fd78330c32a1c7a7df309707e80aacdda4e72',
  },
  {
    type: 'friend_request.received', id: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307',
    targetId: '1797940800000:b8563f671eef439fabac6a5a40fecfcb748ff6a6e3b1042672128d8297ff4d6e',
  },
] as const)('sends the exact inbox message ID for $type on both platforms', ({ type, id, targetId }) => {
  const event: NotificationEvent = { id, type, occurredAt: now, recipientId: device.userId, variables: type === 'challenge.received' ? challengeVariables : {} }
  const privateJob = gameNotificationJob(event, defaultPushRule(type), now)
  const data = { title: privateJob.title, body: privateJob.body, eventId: privateJob.id, type, recipientId: device.userId, targetId }
  expect(buildFcmMessage(device, privateJob, now).data).toEqual(data)
  expect(buildFcmMessage({ ...device, platform: 'web' }, privateJob, now).data).toEqual(data)
})

it.each([
  { type: 'cup.started', id: `cup:${WEEKLY_CUP_START}:started`, targetId: String(WEEKLY_CUP_START) },
  { type: 'cup.ending', id: `cup:${WEEKLY_CUP_START}:ending`, targetId: String(WEEKLY_CUP_START) },
  { type: 'season.started', id: `season:${winterSeason.id}:started`, targetId: winterSeason.id },
  { type: 'season.started', id: 'season:b4311ce9-984a-4f0a-9158-1e7b91a0b307:started', targetId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307' },
] as const)('sends the public competition target for $id', ({ type, id, targetId }) => {
  // The event date is independent of the Cup snapshot week because Cups can be rescheduled.
  const event: NotificationEvent = { id, type, occurredAt: now, variables: { name: 'A Cup', endsAt: '2026-12-23T12:00:00Z' } }
  const publicJob = gameNotificationJob(event, defaultPushRule(type), now)
  expect(buildFcmMessage(device, publicJob, now).data).toEqual({
    title: publicJob.title, body: publicJob.body, eventId: publicJob.id, type, targetId,
  })
})

it.each([
  { type: 'friend_request.received', externalId: 'social-1' },
  { type: 'cup.started', externalId: `cup:0${WEEKLY_CUP_START}:started` },
  { type: 'cup.started', externalId: `cup:${WEEKLY_CUP_START + 1}:started` },
  { type: 'cup.ending', externalId: `cup:${WEEKLY_CUP_START}:started` },
  { type: 'season.started', externalId: 'season:unknown:started' },
  { type: 'season.started', externalId: `season:${winterSeason.id}:started:duplicate` },
] as const)('omits a target for legacy or invalid event $externalId', ({ type, externalId }) => {
  expect(buildFcmMessage(device, { ...job, type, externalId, recipientId: device.userId }, now).data).not.toHaveProperty('targetId')
})

it('omits an inbox target when the stored occurrence time cannot produce a valid message ID', () => {
  const invalidJob = { ...job, type: 'challenge.received' as const, externalId: 'a'.repeat(64), recipientId: device.userId, occurredAt: 10 ** 13 }
  expect(buildFcmMessage(device, invalidJob, now).data).not.toHaveProperty('targetId')
})

it('only removes an explicitly unregistered token, not a malformed payload or bad project', () => {
  expect(classifyFcmResponse(200)).toEqual({ type: 'accepted' })
  expect(classifyFcmResponse(400)).toEqual({ type: 'rejected', failureCode: 'FCM_REJECTED' })
  expect(classifyFcmResponse(400, { error: { status: 'INVALID_ARGUMENT' } }))
    .toEqual({ type: 'rejected', failureCode: 'INVALID_ARGUMENT' })
  expect(classifyFcmResponse(404)).toEqual({ type: 'rejected', failureCode: 'FCM_REJECTED' })
  expect(classifyFcmResponse(404, fcmError('NOT_FOUND', 'UNREGISTERED')))
    .toEqual({ type: 'invalid-token', failureCode: 'UNREGISTERED' })
})

it.each(['challenge.received', 'friend_request.received'] as const)('caps FCM TTL for %s on Android and Web without shortening the job deadline', type => {
  const event: NotificationEvent = { id: 'social-1', type, occurredAt: now, recipientId: '1234', variables: type === 'challenge.received' ? challengeVariables : {} }
  const privateJob = gameNotificationJob(event, defaultPushRule(type), now)
  const deadline = privateJob.deadline
  expect(deadline - now).toBeGreaterThan(2_419_200_000)
  expect(buildFcmMessage(device, privateJob, now).android?.ttl).toBe('2419200s')
  expect(buildFcmMessage({ ...device, platform: 'web' }, privateJob, now).webpush?.headers.TTL).toBe('2419200')
  expect(privateJob.deadline).toBe(deadline)
})

it.each([
  { http: 403, status: 'PERMISSION_DENIED', code: 'SENDER_ID_MISMATCH' },
  { http: 401, status: 'UNAUTHENTICATED', code: 'THIRD_PARTY_AUTH_ERROR' },
  { http: 403, status: 'PERMISSION_DENIED', code: 'THIRD_PARTY_PERMISSION_DENIED' },
])('prefers specific FCM $code over generic $status', ({ http, status, code }) => {
  expect(classifyFcmResponse(http, fcmError(status, code))).toEqual({ type: 'rejected', failureCode: code })
})

it.each([
  { http: 408, code: 'REQUEST_TIMEOUT' },
  { http: 429, code: 'QUOTA_EXCEEDED' },
  { http: 500, code: 'INTERNAL' },
  { http: 502, code: 'HTTP_SERVER_ERROR' },
  { http: 503, code: 'UNAVAILABLE' },
])('preserves a safe retry code for HTTP $http without a response body', ({ http, code }) => {
  expect(classifyFcmResponse(http)).toEqual({ type: 'retry', failureCode: code })
})

it('preserves an allowlisted provider retry reason instead of the generic HTTP fallback', () => {
  expect(classifyFcmResponse(429, fcmError('RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED')))
    .toEqual({ type: 'retry', failureCode: 'QUOTA_EXCEEDED' })
  expect(classifyFcmResponse(503, { error: { status: 'UNAVAILABLE' } }))
    .toEqual({ type: 'retry', failureCode: 'UNAVAILABLE' })
})

it('never includes raw unknown status, details or provider message in diagnostics', () => {
  const secret = 'private-device-token'
  expect(classifyFcmResponse(400, { error: { ...fcmError(secret, secret).error, message: secret } }))
    .toEqual({ type: 'rejected', failureCode: 'FCM_REJECTED' })
  expect(classifyFcmResponse(403, fcmError('PERMISSION_DENIED', secret)))
    .toEqual({ type: 'rejected', failureCode: 'PERMISSION_DENIED' })
  expect(classifyFcmResponse(503, fcmError(secret, secret)))
    .toEqual({ type: 'retry', failureCode: 'UNAVAILABLE' })
  expect(classifyFcmResponse(404, { error: { details: [null, { errorCode: 'UNREGISTERED' }] } }))
    .toEqual({ type: 'rejected', failureCode: 'FCM_REJECTED' })
})

it.each([
  { error: new Error('private-token'), code: 'TRANSPORT_ERROR' },
  { error: new DOMException('private-token', 'TimeoutError'), code: 'REQUEST_TIMEOUT' },
])('records $code without leaking transport exception details', async ({ error, code }) => {
  vi.stubEnv('TRACKFORGE_FCM_SERVICE_ACCOUNT_JSON', JSON.stringify({
    project_id: 'sample-project', client_email: 'sample@project.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nmock\n-----END PRIVATE KEY-----',
  }))
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(error))
  const provider = await configuredFcmProvider()
  await expect(provider?.send(device, job, now)).resolves.toEqual({ type: 'retry', failureCode: code })
})

it('rejects malformed configuration and device registration without exposing either secret', () => {
  vi.stubEnv('TRACKFORGE_FCM_SERVICE_ACCOUNT_JSON', '{bad-secret')
  expect(isFcmConfigured()).toBe(false)
  expect(decodePushDevice({ token: 'abc:xyz', platform: 'android', userId: 'not-trusted' })).toEqual({ token: 'abc:xyz', platform: 'android' })
  expect(() => decodePushDevice({ token: 'bad\ntoken', platform: 'android' })).toThrow('Invalid push device')
  expect(() => decodePushDevice({ token: 'abc', platform: 'desktop' })).toThrow('Invalid push device')
  expect(pushDeviceId('abc:xyz')).not.toContain('abc:xyz')
})
