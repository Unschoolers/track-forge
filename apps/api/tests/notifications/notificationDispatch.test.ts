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
  const h = harness(['a', 'b'], [{ type: 'accepted' }, { type: 'retry' }, { type: 'accepted' }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ cursor: 'a', delivered: 1, attempts: 1, nextAttempt: start + 60_000 })
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.provider.send).toHaveBeenCalledTimes(2)
  h.advance(60_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'sent', delivered: 2, failed: 0 })
  expect(vi.mocked(h.provider.send).mock.calls.map(call => call[0].id)).toEqual(['a', 'b', 'b'])
})

it('records a safe failure reason when provider retries are exhausted', async () => {
  const h = harness(['a'], [{ type: 'retry' }, { type: 'retry' }, { type: 'retry' }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  h.advance(60_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  h.advance(120_000)
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'failed', failed: 1, failureCodes: ['RETRY_EXHAUSTED'] })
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
  expect(h.read().status).toBe('skipped')
  expect(h.provider.send).not.toHaveBeenCalled()
})

it('stops a provider rejection without deleting devices', async () => {
  const h = harness(['a', 'b'], [{ type: 'rejected', failureCode: 'INVALID_ARGUMENT' }])
  await dispatchNotificationJob(h.port, h.provider, h.read())
  expect(h.read()).toMatchObject({ status: 'failed', failed: 1, failureCodes: ['INVALID_ARGUMENT'] })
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

it('fails closed when a social job lacks a recipient', async () => {
  const h = harness(['a'])
  await dispatchNotificationJob(h.port, h.provider, { ...h.read(), type: 'friend_request.received' })
  expect(h.read()).toMatchObject({ status: 'failed', failureCodes: ['MISSING_RECIPIENT'] })
  expect(h.port.deviceIds).not.toHaveBeenCalled()
  expect(h.provider.send).not.toHaveBeenCalled()
})
