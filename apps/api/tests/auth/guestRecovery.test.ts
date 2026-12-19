import { createHash, randomBytes } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { recoverGuest, type GuestRecoveryStore } from '../../src/auth/guestRecovery.js'

const secret = () => randomBytes(32).toString('base64url')
const owner = (value: string) => `guest_${createHash('sha256').update('trackforge:guest-owner:v1').update('\0').update(value).digest('hex').slice(0, 32)}`
function fixture() {
  let current: Awaited<ReturnType<GuestRecoveryStore['read']>> = null
  let version = 0
  let issued = 0
  const issue = vi.fn(async (userId: string) => ({ userId, accessToken: `access-${++issued}`, refreshToken: `refresh-${issued}`, accessExpiresAt: 100, expiresAt: 200 }))
  const revoke = vi.fn(async () => {})
  const store: GuestRecoveryStore = {
    async create(row) { if (current) throw { statusCode: 409 }; current = { ...row, _etag: String(++version) } },
    async read() { return current ? { ...current } : null },
    async activate(row, etag) { if (!current || current._etag !== etag) return false; current = { ...row, _etag: String(++version) }; return true },
    issue, revoke,
  }
  return { store, issue, revoke, change: (patch: object) => { if (current) current = { ...current, ...patch, _etag: String(++version) } } }
}

it('recovers the same guest after a lost response with a freshly issued session', async () => {
  const f = fixture(), key = secret(), id = owner(key)
  const first = await recoverGuest(f.store, key, id, 1)
  const second = await recoverGuest(f.store, key, id, 2)
  expect(first).toMatchObject({ userId: id, accountKind: 'guest' })
  expect(second).toMatchObject({ userId: id, accountKind: 'guest' })
  expect(second.refreshToken).not.toBe(first.refreshToken)
  expect(f.issue).toHaveBeenCalledTimes(2)
  expect((await f.store.read(id))?.recoveryVerifier).not.toContain(key)
})

it('rejects wrong and malformed credentials before issuing a session', async () => {
  const f = fixture(), key = secret(), id = owner(key)
  await recoverGuest(f.store, key, id, 1)
  await expect(recoverGuest(f.store, secret(), id, 2)).rejects.toMatchObject({ status: 401 })
  await expect(recoverGuest(f.store, 'short', id, 2)).rejects.toMatchObject({ status: 400 })
  expect(f.issue).toHaveBeenCalledTimes(1)
})

it.each([{ kind: 'registered' }, { state: 'purging' }, { state: 'linking' }])('never recovers a retired identity: %j', async patch => {
  const f = fixture(), key = secret(), id = owner(key)
  await recoverGuest(f.store, key, id, 1)
  f.change(patch)
  await expect(recoverGuest(f.store, key, id, 2)).rejects.toMatchObject({ status: 401 })
  expect(f.issue).toHaveBeenCalledTimes(1)
})

it('revokes a newly issued session when the identity changes concurrently', async () => {
  const f = fixture(), key = secret(), id = owner(key)
  await recoverGuest(f.store, key, id, 1)
  f.issue.mockImplementationOnce(async userId => { f.change({ state: 'purging' }); return { userId, accessToken: 'access', refreshToken: 'refresh', accessExpiresAt: 100, expiresAt: 200 } })
  await expect(recoverGuest(f.store, key, id, 2)).rejects.toMatchObject({ status: 401 })
  expect(f.revoke).toHaveBeenCalledWith('refresh', 2)
})

it('fails closed when a stored verifier does not match the recovery credential', async () => {
  const f = fixture(), key = secret(), id = owner(key)
  await recoverGuest(f.store, key, id, 1)
  f.change({ recoveryVerifier: 'a'.repeat(64) })
  await expect(recoverGuest(f.store, key, id, 2)).rejects.toMatchObject({ status: 401 })
  expect(f.issue).toHaveBeenCalledTimes(1)
})
