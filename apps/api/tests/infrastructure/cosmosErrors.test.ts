import { afterEach, expect, it, vi } from 'vitest'
import { withCosmosRetry } from '../../src/infrastructure/cosmosErrors.js'

afterEach(() => { vi.useRealTimers() })

it('retries transient Cosmos failures within the declared attempt and delay budget', async () => {
  vi.useFakeTimers()
  const operation = vi.fn().mockRejectedValueOnce({ statusCode: 429, retryAfterInMs: 100 })
    .mockRejectedValueOnce({ statusCode: 503, retryAfterInMs: 200 }).mockResolvedValue('ok')
  const result = withCosmosRetry(operation)
  await vi.advanceTimersByTimeAsync(300)
  await expect(result).resolves.toBe('ok')
  expect(operation).toHaveBeenCalledTimes(3)
})

it('does not exceed the Cosmos retry delay budget when Retry-After is larger', async () => {
  vi.useFakeTimers()
  const failure = { statusCode: 429, retryAfterInMs: 5_001 }
  const operation = vi.fn().mockRejectedValue(failure)
  await expect(withCosmosRetry(operation)).rejects.toBe(failure)
  expect(operation).toHaveBeenCalledOnce()
})

it.each([409, 412, 400])('does not retry a non-transient or conditional-write result (%s)', async statusCode => {
  const failure = { statusCode }
  const operation = vi.fn().mockRejectedValue(failure)
  await expect(withCosmosRetry(operation)).rejects.toBe(failure)
  expect(operation).toHaveBeenCalledOnce()
})
