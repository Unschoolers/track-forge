import { afterEach, expect, it, vi } from 'vitest'
import { buildFcmMessage, classifyFcmResponse, isFcmConfigured } from '../../src/notifications/fcmProvider.js'
import { defaultPushRule, gameNotificationJob, manualNotificationJob, type NotificationEvent } from '../../src/notifications/notificationModel.js'
import { decodePushDevice, type PushDevice } from '../../src/notifications/pushDeviceStore.js'
import { pushDeviceId } from '../../src/notifications/pushDeviceIdentity.js'

const now = Date.parse('2026-12-22T12:00:00Z')
const job = manualNotificationJob({ action: 'schedule', id: 'test-123', title: 'Race!', body: 'A Cup is ready', scheduledAt: now }, now)
const device: PushDevice = {
  id: pushDeviceId('sample-token'), kind: 'push-device-v1', userId: '1234', platform: 'android',
  token: 'sample-token', registeredAt: now, expiresAt: now + 1000, ttl: 1,
}

afterEach(() => vi.unstubAllEnvs())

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
    id: 'friendship-1', type: 'challenge.received', occurredAt: now, recipientId: '1234', variables: {},
  }
  const privateJob = gameNotificationJob(event, defaultPushRule(event.type), now)
  expect(buildFcmMessage(device, privateJob, now).data).toMatchObject({ recipientId: '1234', type: 'challenge.received' })
  expect(buildFcmMessage(device, job, now).data).not.toHaveProperty('recipientId')
})

it('only removes an explicitly unregistered token, not a malformed payload or bad project', () => {
  expect(classifyFcmResponse(200)).toEqual({ type: 'accepted' })
  expect(classifyFcmResponse(429)).toEqual({ type: 'retry' })
  expect(classifyFcmResponse(503)).toEqual({ type: 'retry' })
  expect(classifyFcmResponse(400)).toEqual({ type: 'rejected', failureCode: 'FCM_REJECTED' })
  expect(classifyFcmResponse(400, { error: { status: 'INVALID_ARGUMENT' } }))
    .toEqual({ type: 'rejected', failureCode: 'INVALID_ARGUMENT' })
  expect(classifyFcmResponse(404)).toEqual({ type: 'rejected', failureCode: 'FCM_REJECTED' })
  expect(classifyFcmResponse(404, { error: { details: [
    { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' },
  ] } })).toEqual({ type: 'invalid-token', failureCode: 'UNREGISTERED' })
})

it('rejects malformed configuration and device registration without exposing either secret', () => {
  vi.stubEnv('TRACKFORGE_FCM_SERVICE_ACCOUNT_JSON', '{bad-secret')
  expect(isFcmConfigured()).toBe(false)
  expect(decodePushDevice({ token: 'abc:xyz', platform: 'android', userId: 'not-trusted' })).toEqual({ token: 'abc:xyz', platform: 'android' })
  expect(() => decodePushDevice({ token: 'bad\ntoken', platform: 'android' })).toThrow('Invalid push device')
  expect(() => decodePushDevice({ token: 'abc', platform: 'desktop' })).toThrow('Invalid push device')
  expect(pushDeviceId('abc:xyz')).not.toContain('abc:xyz')
})
