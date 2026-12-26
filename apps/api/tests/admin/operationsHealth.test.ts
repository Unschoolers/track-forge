import { afterEach, expect, it, vi } from 'vitest'
import { createMetadataProbe } from '../../src/admin/operations/health.js'

afterEach(() => vi.useRealTimers())

it('bounds response time and prevents overlapping metadata reads until the old read settles', async () => {
  vi.useFakeTimers()
  let complete: () => void = () => undefined
  const read = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve }))
    .mockResolvedValue(undefined)
  const probe = createMetadataProbe(read, 100)
  const first = probe()
  await vi.advanceTimersByTimeAsync(100)
  expect(await first).toMatchObject({ status: 'unavailable', reason: 'deadline' })
  expect(await probe()).toMatchObject({ status: 'unavailable', reason: 'probe-busy' })
  expect(read).toHaveBeenCalledTimes(1)
  complete()
  await vi.advanceTimersByTimeAsync(0)
  expect(await probe()).toMatchObject({ status: 'healthy' })
  expect(read).toHaveBeenCalledTimes(2)
})

it('allows a later probe after a rejected metadata read', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('storage')).mockResolvedValue(undefined)
  const probe = createMetadataProbe(read)
  expect(await probe()).toMatchObject({ status: 'unavailable', reason: 'probe-failed' })
  expect(await probe()).toMatchObject({ status: 'healthy' })
})

it('does not write to a completed invocation when a timed-out probe later rejects', async () => {
  vi.useFakeTimers()
  const deferred = Promise.withResolvers<void>()
  const report = vi.fn()
  const probe = createMetadataProbe(() => deferred.promise, 100)
  const result = probe(report)
  await vi.advanceTimersByTimeAsync(100)
  expect(await result).toMatchObject({ reason: 'deadline' })
  deferred.reject(new Error('late provider response'))
  await vi.advanceTimersByTimeAsync(0)
  expect(report).not.toHaveBeenCalled()
})
