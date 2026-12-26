import { expect, it, vi } from 'vitest'
import { dispatchNotificationJob, type NotificationDispatchPort } from '../../src/notifications/notificationDispatch.js'
import { manualNotificationJob, type NotificationJob } from '../../src/notifications/notificationModel.js'
import type { PushDevice } from '../../src/notifications/pushDeviceStore.js'
import type { PushDeliveryProvider, PushSendResult } from '../../src/notifications/fcmProvider.js'

const start = Date.parse('2026-12-22T12:00:00Z')
function manualJob(): NotificationJob {
  return { ...manualNotificationJob({ action: 'schedule', id: 'test', title: 'Go!', body: 'Race now.', scheduledAt: start }, start), _etag: 'first' }
}
function device(id: string): PushDevice {
  return { id, kind: 'push-device-v1', userId: '123', platform: 'android', token: id, registeredAt: start, expiresAt: start + 1000, ttl: 1 }
}

function harness(ids: string[], results: PushSendResult[] = []) {
  let now = start
  let row = manualJob()
  const port: NotificationDispatchPort = {
    now: () => now,
    checkpoint: vi.fn(async job => { row = { ...job, _etag: 'next' }; return row }),
    deviceIds: vi.fn(async after => ({ ids: ids.filter(id => id > after), hasMore: false })),
    activeDevice: vi.fn(async id => id === 'revoked' ? undefined : device(id)),
    removeDevice: vi.fn(async () => {}),
  }
  const provider: PushDeliveryProvider = {
    send: vi.fn(async () => results.shift() ?? { type: 'accepted' as const }),
  }
  return { port, provider, read: () => row, advance: (ms: number) => { now += ms } }
}

it('checkpoints each accepted device, ignores revoked opt-ins and removes invalid registration revisions', async () => {
  const h = harness(['a', 'b', 'revoked'], [{ type: 'accepted' }, { type: 'invalid-token', failureCode: 'UNREGISTERED' }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'sent', cursor: 'revoked', delivered: 1, failed: 1 })
  expect(h.provider.send).toHaveBeenCalledTimes(2)
  expect(h.port.removeDevice).toHaveBeenCalledWith(device('b'))
  expect(h.read().failureCodes).toEqual(['UNREGISTERED'])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read().status).toBe('sent')
  expect(h.provider.send).toHaveBeenCalledTimes(2)
})

it('does not replay previous checkpoints when a transient FCM failure is retried', async () => {
  const h = harness(['a', 'b'], [{ type: 'accepted' }, { type: 'retry', failureCode: 'UNAVAILABLE' }, { type: 'accepted' }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ cursor: 'a', delivered: 1, attempts: 1, nextAttempt: start + 60_000 })
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.provider.send).toHaveBeenCalledTimes(2)
  h.advance(60_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'sent', delivered: 2, failed: 0 })
  expect(h.read().failureCodes).toBeUndefined()
  expect(vi.mocked(h.provider.send).mock.calls.map(call => call[0].id)).toEqual(['a', 'b', 'b'])
})

it.each(['QUOTA_EXCEEDED', 'UNAVAILABLE', 'TRANSPORT_ERROR'] as const)('records %s when provider retries are exhausted', async failureCode => {
  const h = harness(['a'], [{ type: 'retry', failureCode }, { type: 'retry', failureCode }, { type: 'retry', failureCode }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read().failureCodes).toBeUndefined()
  h.advance(60_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read().failureCodes).toBeUndefined()
  h.advance(120_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'failed', failed: 1, failureCodes: [failureCode, 'RETRY_EXHAUSTED'] })
})

it('records the final retry cause, deduplicated and bounded even when it was already in history', async () => {
  const h = harness(['a'], [
    { type: 'retry', failureCode: 'UNAVAILABLE' },
    { type: 'retry', failureCode: 'UNAVAILABLE' },
    { type: 'retry', failureCode: 'QUOTA_EXCEEDED' },
  ])
  await dispatchNotificationJob(h.port, h.provider, {
    ...h.read(), failureCodes: ['QUOTA_EXCEEDED', 'INVALID_ARGUMENT', 'UNREGISTERED', 'UNAVAILABLE', 'TRANSPORT_ERROR'],
  })
  h.advance(60_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  h.advance(120_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read().failureCodes).toEqual(['UNREGISTERED', 'UNAVAILABLE', 'TRANSPORT_ERROR', 'QUOTA_EXCEEDED', 'RETRY_EXHAUSTED'])
})

it.each([
  { stored: 'private-token', expected: ['INVALID_ARGUMENT'] },
  { stored: ['private-token', 'UNREGISTERED', 'UNREGISTERED'], expected: ['UNREGISTERED', 'INVALID_ARGUMENT'] },
])('sanitizes malformed persisted diagnostics when appending a failure', async ({ stored, expected }) => {
  const h = harness(['a'], [{ type: 'rejected', failureCode: 'INVALID_ARGUMENT' }])
  const candidate = h.read()
  Reflect.set(candidate, 'failureCodes', stored)
  await dispatchNotificationJob(h.port, h.provider, candidate)
  expect(h.read()).toMatchObject({ status: 'failed', failureCodes: expected })
})

it('never dispatches without a claim, provider, or after a deadline', async () => {
  const h = harness(['a'])
  await dispatchNotificationJob(h.port, undefined, h.read())
  expect(h.read().status).toBe('pending')
  vi.mocked(h.port.checkpoint).mockResolvedValueOnce(undefined)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.provider.send).not.toHaveBeenCalled()
  h.advance(86_400_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'skipped', failed: 0, delivered: 0, failureCodes: ['JOB_EXPIRED'] })
  expect(h.provider.send).not.toHaveBeenCalled()
})

it('stops a provider rejection without deleting devices', async () => {
  const h = harness(['a', 'b'], [{ type: 'rejected', failureCode: 'INVALID_ARGUMENT' }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'failed', failed: 1, failureCodes: ['INVALID_ARGUMENT'] })
  expect(h.provider.send).toHaveBeenCalledTimes(1)
  expect(h.port.removeDevice).not.toHaveBeenCalled()
})

it.each(['SENDER_ID_MISMATCH', 'THIRD_PARTY_AUTH_ERROR', 'THIRD_PARTY_PERMISSION_DENIED'] as const)('continues a private job past a %s rejection to another eligible device without deleting the rejected device', async failureCode => {
  const h = harness(['a', 'b'], [{ type: 'rejected', failureCode }, { type: 'accepted' }])
  await dispatchNotificationJob(h.port, h.provider, { ...h.read(), type: 'challenge.received', recipientId: '123' })
  expect(h.read()).toMatchObject({ status: 'sent', cursor: 'b', delivered: 1, failed: 1, failureCodes: [failureCode] })
  expect(vi.mocked(h.provider.send).mock.calls.map(call => call[0].id)).toEqual(['a', 'b'])
  expect(h.port.removeDevice).not.toHaveBeenCalled()
})

it('still stops generic private rejections instead of retrying the same failing payload on another installation', async () => {
  const h = harness(['a', 'b'], [{ type: 'rejected', failureCode: 'INVALID_ARGUMENT' }, { type: 'accepted' }])
  await dispatchNotificationJob(h.port, h.provider, { ...h.read(), type: 'friend_request.received', recipientId: '123' })
  expect(h.read()).toMatchObject({ status: 'failed', delivered: 0, failed: 1, failureCodes: ['INVALID_ARGUMENT'] })
  expect(h.provider.send).toHaveBeenCalledTimes(1)
  expect(h.port.removeDevice).not.toHaveBeenCalled()
})

it('keeps public campaigns fail-closed on a sender mismatch', async () => {
  const h = harness(['a', 'b'], [{ type: 'rejected', failureCode: 'SENDER_ID_MISMATCH' }, { type: 'accepted' }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'failed', delivered: 0, failed: 1, failureCodes: ['SENDER_ID_MISMATCH'] })
  expect(h.provider.send).toHaveBeenCalledTimes(1)
  expect(h.port.removeDevice).not.toHaveBeenCalled()
})

it('never sends a social notification to a device belonging to another account', async () => {
  const h = harness(['a', 'b'])
  vi.mocked(h.port.activeDevice).mockResolvedValueOnce({ ...device('a'), userId: 'other' })
  await dispatchNotificationJob(h.port, h.provider, { ...h.read(), type: 'challenge.received', recipientId: '123' })
  expect(h.provider.send).toHaveBeenCalledTimes(1)
  expect(vi.mocked(h.provider.send).mock.calls[0]?.[0].id).toBe('b')
})

it('records no eligible devices when every candidate for a private social job is revoked or belongs to another account', async () => {
  const h = harness(['a', 'revoked'])
  vi.mocked(h.port.activeDevice).mockResolvedValueOnce({ ...device('a'), userId: 'other' })
  await dispatchNotificationJob(h.port, h.provider, { ...h.read(), type: 'challenge.received', recipientId: '123' })
  expect(h.provider.send).not.toHaveBeenCalled()
  expect(h.read()).toMatchObject({ status: 'skipped', delivered: 0, failed: 0, failureCodes: ['NO_ELIGIBLE_DEVICES'] })
})

it('records no eligible devices for an empty private audience but not an empty public audience', async () => {
  const privatePush = harness([])
  await dispatchNotificationJob(privatePush.port, privatePush.provider, {
    ...privatePush.read(), type: 'friend_request.received', recipientId: '123',
  })
  expect(privatePush.read()).toMatchObject({ status: 'skipped', delivered: 0, failed: 0, failureCodes: ['NO_ELIGIBLE_DEVICES'] })
  const publicPush = harness([])
  await dispatchNotificationJob(publicPush.port, publicPush.provider, publicPush.read())
  expect(publicPush.read()).toMatchObject({ status: 'skipped', delivered: 0, failed: 0 })
  expect(publicPush.read().failureCodes).toBeUndefined()
})

it('does not add expiry or audience diagnostics to a disabled private job', async () => {
  const h = harness([])
  h.advance(86_400_000)
  await dispatchNotificationJob(h.port, h.provider, { ...h.read(), type: 'friend_request.received', recipientId: '123', status: 'skipped' })
  expect(h.port.checkpoint).not.toHaveBeenCalled()
  expect(h.port.deviceIds).not.toHaveBeenCalled()
})

it('fails closed when a social job lacks a recipient', async () => {
  const h = harness(['a'])
  await dispatchNotificationJob(h.port, h.provider, { ...h.read(), type: 'friend_request.received' })
  expect(h.read()).toMatchObject({ status: 'failed', failureCodes: ['MISSING_RECIPIENT'] })
  expect(h.port.deviceIds).not.toHaveBeenCalled()
  expect(h.provider.send).not.toHaveBeenCalled()
})
