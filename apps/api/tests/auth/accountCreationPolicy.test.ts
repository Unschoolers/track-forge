import { expect, it, vi } from 'vitest'
import { accountCreationScope, admitAccountCreation } from '../../src/auth/accountCreationPolicy.js'
import type { AccountCreationRateStore } from '../../src/auth/accountCreationStore.js'

const secret = 'a'.repeat(64)
const installation = 'b'.repeat(32)
const HOUR = 60 * 60_000
const DAY = 24 * HOUR

it.each([
  '192.0.2.4', '192.0.2.4:12345', '::ffff:192.0.2.4', '[::ffff:c000:204]:56789',
])('normalizes IPv4 and mapped IPv6 to one network quota: %s', address => {
  expect(accountCreationScope(new Headers({ 'Client-IP': address, 'X-Forwarded-For': '203.0.113.1' }))).toEqual({ network: 'ipv4:192:0:2:4' })
})

it('groups IPv6 clients by /64 and ignores forwarded or invalid installation headers', () => {
  const first = new Headers({ 'Client-IP': '[2001:db8:abcd:1234::1]:1234', 'X-TrackForge-Installation': installation })
  const second = new Headers({ 'Client-IP': '2001:0db8:abcd:1234:ffff::2', 'X-Forwarded-For': '1.2.3.4', 'X-TrackForge-Installation': 'spoofed' })
  expect(accountCreationScope(first)).toEqual({ network: 'ipv6:2001:db8:abcd:1234', installation })
  expect(accountCreationScope(second)).toEqual({ network: 'ipv6:2001:db8:abcd:1234' })
  expect(accountCreationScope(new Headers({ 'X-Forwarded-For': '192.0.2.4', 'X-Client-IP': '192.0.2.4' }))).toEqual({ network: 'unknown' })
})

it('shares network, device and global quotas across auth providers without recording raw identifiers', async () => {
  const consume = vi.fn<AccountCreationRateStore['consume']>().mockResolvedValue(true)
  const store = { consume }
  const scope = { network: 'ipv4:192:0:2:4', installation }
  await admitAccountCreation(store, scope, 'guest:guest_123', secret, { now: 0 })
  await admitAccountCreation(store, scope, 'google:123', secret, { now: 0 })
  await admitAccountCreation(store, scope, 'email:verified-address-id', secret, { now: 0 })
  const calls = consume.mock.calls
  expect(calls).toHaveLength(9)
  for (const offset of [0, 3, 6]) {
    expect(calls[offset]?.slice(0, 3)).toEqual([calls[0]?.[0], [{ windowMs: HOUR, maximum: 10 }], 0])
    expect(calls[offset + 1]?.slice(0, 3)).toEqual([calls[1]?.[0], [{ windowMs: HOUR, maximum: 100 }], 0])
    expect(calls[offset + 2]?.slice(0, 3)).toEqual([calls[2]?.[0], [{ windowMs: DAY, maximum: 3 }, { windowMs: 30 * DAY, maximum: 5 }], 0])
  }
  expect(new Set(calls.map(call => call[0])).size).toBe(3)
  expect(new Set(calls.map(call => call[3])).size).toBe(6)
  expect(JSON.stringify(calls)).not.toContain(scope.network)
  expect(JSON.stringify(calls)).not.toContain(installation)
  expect(JSON.stringify(calls)).not.toContain('guest_123')
})

it('fails closed on exhausted quotas, unconfigured privacy key or storage failure', async () => {
  const scope = { network: 'unknown', installation }
  const consume = vi.fn<AccountCreationRateStore['consume']>().mockResolvedValueOnce(false)
  const store = { consume }
  await expect(admitAccountCreation(store, scope, 'guest:new', '', { now: 0 })).rejects.toMatchObject({ status: 503 })
  expect(consume).not.toHaveBeenCalled()
  await expect(admitAccountCreation(store, scope, 'guest:new', secret, { now: 0 })).rejects.toMatchObject({ status: 429 })
  expect(consume).toHaveBeenCalledTimes(1)
  consume.mockRejectedValueOnce(new Error('storage unavailable'))
  await expect(admitAccountCreation(store, scope, 'guest:new', secret, { now: 0 })).rejects.toThrow('storage unavailable')
})

it('does not bypass network or global protection when the installation signal is absent', async () => {
  const consume = vi.fn<AccountCreationRateStore['consume']>().mockResolvedValue(true)
  await admitAccountCreation({ consume }, { network: 'unknown' }, 'guest:new', secret, { now: 0 })
  expect(consume).toHaveBeenCalledTimes(2)
  expect(consume.mock.calls.map(call => call[1])).toEqual([[{ windowMs: HOUR, maximum: 10 }], [{ windowMs: HOUR, maximum: 100 }]])
})

it('binds retry receipts to the network and installation so rotating hints cannot amplify storage', async () => {
  const consume = vi.fn<AccountCreationRateStore['consume']>().mockResolvedValue(true)
  const network = 'unknown'
  await admitAccountCreation({ consume }, { network, installation }, 'google:123', secret, { now: 0 })
  await admitAccountCreation({ consume }, { network, installation: 'c'.repeat(32) }, 'google:123', secret, { now: 0 })
  const calls = consume.mock.calls
  expect(calls[0]?.[0]).toBe(calls[3]?.[0])
  expect(calls[0]?.[3]).not.toBe(calls[3]?.[3])
  expect(calls[1]?.[3]).not.toBe(calls[4]?.[3])
  expect(calls[2]?.[3]).toBe(calls[5]?.[3])
  consume.mockClear().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  await expect(admitAccountCreation({ consume }, { network, installation }, 'google:124', secret, { now: 0 })).rejects.toMatchObject({ status: 429 })
  expect(consume).toHaveBeenCalledTimes(2)
})

it('uses the active administrator policy instead of the original defaults', async () => {
  const consume = vi.fn<AccountCreationRateStore['consume']>().mockResolvedValue(true)
  const rules = { networkPerHour: 25, globalPerHour: 200, installationPerDay: 7, installationPerMonth: 12 }
  await admitAccountCreation({ consume }, { network: 'unknown', installation }, 'guest:new', secret, { now: 0, rules })
  expect(consume.mock.calls.map(call => call[1])).toEqual([
    [{ windowMs: HOUR, maximum: 25 }],
    [{ windowMs: HOUR, maximum: 200 }],
    [{ windowMs: DAY, maximum: 7 }, { windowMs: 30 * DAY, maximum: 12 }],
  ])
})
