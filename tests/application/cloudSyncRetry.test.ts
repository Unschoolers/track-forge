import { expect, it } from 'vitest'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { SessionUnavailable } from '@/application/progression/deviceSession'
import { syncRetryAt } from '@/application/progression/cloudSyncRetry'

it('backs off safe full sync passes and honors wrapped Retry-After', () => {
  const now = 1000
  expect(syncRetryAt(new CloudHttpError('network'), now, 0, false)).toBe(2000)
  expect(syncRetryAt(new CloudHttpError('server', 503), now, 3, false)).toBe(9000)
  expect(syncRetryAt(new Error('temporary', { cause: new CloudHttpError('throttled', 429, 61_000) }), now, 0, true)).toBe(61_000)
  expect(syncRetryAt(new SessionUnavailable(429, '60'), now, 0, false)).toBe(61_000)
  expect(syncRetryAt(new CloudHttpError('server', 503), now, 4, false)).toBeNull()
})
it('only reconciles conflicts and stale version IDs in the library; never retries denial or malformed data', () => {
  for (const category of ['conflict', 'not-found'] as const) {
    expect(syncRetryAt(new CloudHttpError(category), 1000, 0, true)).toBe(2000)
    expect(syncRetryAt(new CloudHttpError(category), 1000, 0, false)).toBeNull()
  }
  for (const category of ['denied', 'authentication', 'invalid-payload', 'cancelled'] as const) {
    expect(syncRetryAt(new CloudHttpError(category), 1000, 0, true)).toBeNull()
  }
  expect(syncRetryAt(new Error('storage quota'), 1000, 0, true)).toBeNull()
})
