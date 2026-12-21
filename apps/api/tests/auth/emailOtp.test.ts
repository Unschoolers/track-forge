import { describe, expect, it, vi } from 'vitest'
import type { AccountCreationRateStore } from '../../src/auth/accountCreationStore.js'
import { canonicalEmail, EmailOtpService } from '../../src/auth/emailOtp.js'
import { EMAIL_OTP_ATTEMPTS, EMAIL_OTP_TTL_SECONDS, type EmailOtpStore, type StoredEmailOtp } from '../../src/auth/emailOtpStore.js'

function setup() {
  const rows = new Map<string, StoredEmailOtp>()
  let clock = 1_000_000
  let revision = 0
  const store: EmailOtpStore = {
    async read(id) { return rows.get(id) ?? null },
    async write(row, etag) {
      if ((rows.get(row.id)?.etag ?? null) !== etag) return false
      rows.set(row.id, { ...row, etag: String(++revision) })
      return true
    },
  }
  const counters = new Map<string, { expires: number; count: number }>()
  const limits: AccountCreationRateStore = {
    async consume(key, policies, now) {
      const policy = policies[0]
      if (!policy) throw new Error('Missing policy')
      let counter = counters.get(key)
      if (!counter || now >= counter.expires) {
        counter = { expires: now + policy.windowMs, count: 0 }
        counters.set(key, counter)
      }
      if (counter.count >= policy.maximum) return false
      counter.count++
      return true
    },
  }
  const deliver = vi.fn<(email: string, code: string) => Promise<void>>().mockResolvedValue()
  const service = new EmailOtpService({ store, limits, secret: 'ab'.repeat(32), deliver, now: () => clock })
  return { service, store, limits, rows, deliver, advance: (ms: number) => { clock += ms } }
}
function codeFrom(deliver: ReturnType<typeof setup>['deliver']): string {
  const call = deliver.mock.calls.at(-1)
  if (!call) throw new Error('No message delivered')
  return call[1]
}
const ADDRESS = 'driver@example.com'
const NETWORK = 'ipv4:192:0:2:1'
describe('email OTP', () => {
  it('normalizes addresses without folding provider aliases', () => {
    expect(canonicalEmail(' Driver+race@Example.COM ')).toBe('driver+race@example.com')
    for (const value of ['a..b@example.com', '.a@example.com', 'a@localhost', 'a b@example.com', `${'x'.repeat(65)}@example.com`])
      expect(canonicalEmail(value)).toBeNull()
  })
  it('stores only keyed digests and consumes once under concurrent verification', async () => {
    const { service, rows, deliver } = setup()
    const { challengeId } = await service.start(' Driver@Example.com ', NETWORK)
    const code = codeFrom(deliver)
    expect(deliver).toHaveBeenCalledWith(ADDRESS, expect.stringMatching(/^\d{6}$/))
    expect(JSON.stringify([...rows.values()])).not.toContain(ADDRESS)
    const results = await Promise.all(Array.from({ length: 4 }, () => service.verify(challengeId, code, NETWORK)))
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(results.find(Boolean)?.subject).toMatch(/^email_[a-f0-9]{64}$/)
    expect(await service.verify(challengeId, code, NETWORK)).toBeNull()
  })
  it('expires and rejects old challenges after resend', async () => {
    const { service, deliver, advance } = setup()
    const first = await service.start(ADDRESS, NETWORK)
    const firstCode = codeFrom(deliver)
    await expect(service.start(ADDRESS, NETWORK)).rejects.toMatchObject({ reason: 'throttled' })
    advance(60_000)
    const second = await service.start(ADDRESS, NETWORK)
    expect(await service.verify(first.challengeId, firstCode, NETWORK)).toBeNull()
    advance(EMAIL_OTP_TTL_SECONDS * 1_000)
    expect(await service.verify(second.challengeId, codeFrom(deliver), NETWORK)).toBeNull()
  })
  it('limits wrong guesses under concurrency', async () => {
    const { service, deliver, rows } = setup()
    const { challengeId } = await service.start(ADDRESS, NETWORK)
    const correct = codeFrom(deliver)
    const wrong = correct === '000000' ? '111111' : '000000'
    await Promise.all(Array.from({ length: EMAIL_OTP_ATTEMPTS }, () => service.verify(challengeId, wrong, NETWORK)))
    expect([...rows.values()][0]?.attempts).toBe(EMAIL_OTP_ATTEMPTS)
    expect(await service.verify(challengeId, correct, NETWORK)).toBeNull()
  })
  it('charges malformed verification to network and global limits', async () => {
    const { service } = setup()
    for (let i = 0; i < 300; i++) await service.verify('invalid', 'invalid', `network-${Math.floor(i / 30)}`)
    await expect(service.verify('invalid', 'invalid', 'fresh-network')).rejects.toMatchObject({ reason: 'throttled' })
  })
  it('invalidates undelivered challenges', async () => {
    const { service, rows, deliver } = setup()
    deliver.mockRejectedValueOnce(new Error('provider secret'))
    await expect(service.start(ADDRESS, NETWORK)).rejects.toMatchObject({ reason: 'unavailable' })
    expect([...rows.values()][0]?.consumed).toBe(true)
  })
  it('rejects weak keys and propagates rate store outages', async () => {
    const { store, limits, deliver } = setup()
    expect(() => new EmailOtpService({ store, limits, deliver, secret: '' })).toThrow()
    const broken: AccountCreationRateStore = { async consume() { throw new Error('storage unavailable') } }
    const service = new EmailOtpService({ store, limits: broken, deliver, secret: 'ab'.repeat(32) })
    await expect(service.verify('bad', 'bad', NETWORK)).rejects.toThrow('storage unavailable')
    await expect(service.start(ADDRESS, NETWORK)).rejects.toThrow('storage unavailable')
    expect(deliver).not.toHaveBeenCalled()
  })
})
