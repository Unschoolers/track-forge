import { expect, it, vi } from 'vitest'
import { AccountSyncFlight } from '@/application/progression/accountSyncFlight'

it('shares a typed in-flight result only with the same account and epoch', async () => {
  const flight = new AccountSyncFlight<string>('Synchronization already active')
  const scope = { owner: 'first', epoch: 1 }
  let release: ((value: string) => void) | undefined
  const result = new Promise<string>(resolve => { release = resolve })
  const operation = vi.fn(() => result)
  const first = flight.run(scope, operation)
  expect(flight.run(scope, operation)).toBe(first)
  await expect(flight.run({ owner: 'second', epoch: 1 }, operation)).rejects.toThrow('Synchronization already active')
  await expect(flight.run({ owner: 'first', epoch: 2 }, operation)).rejects.toThrow('Synchronization already active')
  if (!release) throw new Error('Test promise was not initialized')
  release('done')
  await expect(first).resolves.toBe('done')
  expect(operation).toHaveBeenCalledOnce()
  await expect(flight.run({ owner: 'second', epoch: 2 }, async () => 'next')).resolves.toBe('next')
})

it('releases the account scope after a failed operation and preserves its error', async () => {
  const flight = new AccountSyncFlight<number>('Synchronization already active')
  const failure = new Error('Offline')
  const scope = { owner: 'first', epoch: undefined }
  await expect(flight.run(scope, async () => { throw failure })).rejects.toBe(failure)
  await expect(flight.run(scope, async () => 2)).resolves.toBe(2)
})
