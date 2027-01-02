import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { expect, it } from 'vitest'
import { authorizeAdminSession, createAdminSession, useAdminProof, type AdminSession, type AdminSessionStore } from '../../src/admin/adminSessions.js'

const owner = { subject: '123', audience: 'admin-client' }
const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
function proof(id: string, at: number, action = 'refresh', privateKey = key.privateKey) {
  const nonce = randomUUID()
  const message = ['trackforge-admin-v1', action, id, String(at), nonce].join('\n')
  return { id, at, nonce, signature: sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url') }
}
function memoryStore() {
  let row: (AdminSession & { _etag: string }) | null = null
  let version = 0
  const store: AdminSessionStore = {
    async create(value) { row = { ...value, _etag: String(++version) } },
    async read(id) { return row?.id === id ? { ...row } : null },
    async replace(value, etag) {
      if (row?._etag !== etag) throw { statusCode: 412 }
      row = { ...value, _etag: String(++version) }
    },
    async remove(id, etag) {
      if (row?.id !== id || row._etag !== etag) throw { statusCode: 412 }
      row = null
    },
  }
  return { store, snapshot: () => row }
}
it('enrolls a device, refreshes short access, and never persists a raw bearer', async () => {
  const { store, snapshot } = memoryStore()
  const initial = await createAdminSession(store, owner, key.publicKey.export({ format: 'jwk' }), 1000)
  expect(initial.expiresAt - 1000).toBe(30 * 86400000)
  expect(JSON.stringify(snapshot())).not.toContain(initial.accessToken.split('.')[2])
  await authorizeAdminSession(store, owner, initial.accessToken, 1001)
  await expect(authorizeAdminSession(store, owner, initial.accessToken, initial.accessExpiresAt)).rejects.toMatchObject({ status: 401 })
  const at = initial.accessExpiresAt + 1
  const refreshed = await useAdminProof(store, owner, 'refresh', proof(initial.id, at), at)
  if (!refreshed) throw new Error('Missing refresh result')
  expect(refreshed.expiresAt).toBe(initial.expiresAt)
  await authorizeAdminSession(store, owner, refreshed.accessToken, at)
  await expect(authorizeAdminSession(store, { ...owner, subject: '456' }, refreshed.accessToken, at)).rejects.toMatchObject({ status: 401 })
  await expect(authorizeAdminSession(store, { ...owner, audience: 'different' }, refreshed.accessToken, at)).rejects.toMatchObject({ status: 401 })
})
it('rejects wrong keys, stale proofs and concurrent replay; revokes all access on sign-out', async () => {
  const { store } = memoryStore()
  const initial = await createAdminSession(store, owner, key.publicKey.export({ format: 'jwk' }), 1000)
  const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  await expect(useAdminProof(store, owner, 'refresh', proof(initial.id, 1001, 'refresh', other.privateKey), 1001)).rejects.toMatchObject({ status: 401 })
  await expect(useAdminProof(store, owner, 'refresh', proof(initial.id, 1001), 1000000)).rejects.toMatchObject({ status: 400 })
  const request = proof(initial.id, 1002)
  const results = await Promise.allSettled([useAdminProof(store, owner, 'refresh', request, 1002), useAdminProof(store, owner, 'refresh', request, 1002)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  await expect(useAdminProof(store, owner, 'logout', proof(initial.id, 1003), 1003)).rejects.toMatchObject({ status: 401 })
  await useAdminProof(store, owner, 'logout', proof(initial.id, 1004, 'logout'), 1004)
  await expect(authorizeAdminSession(store, owner, initial.accessToken, 1005)).rejects.toMatchObject({ status: 401 })
  await expect(useAdminProof(store, owner, 'refresh', proof(initial.id, 1005), 1005)).rejects.toMatchObject({ status: 401 })
})
it('rejects malformed public keys and refuses to extend the absolute session expiration', async () => {
  const { store } = memoryStore()
  await expect(createAdminSession(store, owner, { kty: 'RSA' }, 1000)).rejects.toMatchObject({ status: 400 })
  const issued = await createAdminSession(store, owner, key.publicKey.export({ format: 'jwk' }), 1000)
  await expect(useAdminProof(store, owner, 'refresh', proof(issued.id, issued.expiresAt), issued.expiresAt)).rejects.toMatchObject({ status: 401 })
})

it('allows separate browser tabs to renew at the same timestamp without accepting replay', async () => {
  const { store } = memoryStore()
  const initial = await createAdminSession(store, owner, key.publicKey.export({ format: 'jwk' }), 1000)
  const first = proof(initial.id, 1001)
  const second = proof(initial.id, 1001)
  const results = await Promise.all([useAdminProof(store, owner, 'refresh', first, 1001), useAdminProof(store, owner, 'refresh', second, 1001)])
  for (const result of results) {
    if (!result) throw new Error('Missing access')
    await authorizeAdminSession(store, owner, result.accessToken, 1001)
  }
  await expect(useAdminProof(store, owner, 'refresh', first, 1001)).rejects.toMatchObject({ status: 401 })
})

it('keeps the verified owner scope stable across enrollments and refresh, and separates accounts and audiences', async () => {
  const { store } = memoryStore()
  const initial = await createAdminSession(store, owner, key.publicKey.export({ format: 'jwk' }), 1000)
  const refreshed = await useAdminProof(store, owner, 'refresh', proof(initial.id, 1001), 1001)
  const anotherDevice = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' })
  const sameOwner = await createAdminSession(memoryStore().store, owner, anotherDevice, 2000)
  const otherOwner = await createAdminSession(memoryStore().store, { ...owner, subject: '456' }, anotherDevice, 2000)
  const otherAudience = await createAdminSession(memoryStore().store, { ...owner, audience: 'another-admin-client' }, anotherDevice, 2000)

  expect(initial.ownerScope).toMatch(/^[a-f0-9]{64}$/)
  expect(refreshed?.ownerScope).toBe(initial.ownerScope)
  expect(sameOwner.id).not.toBe(initial.id)
  expect(sameOwner.ownerScope).toBe(initial.ownerScope)
  expect(otherOwner.ownerScope).not.toBe(initial.ownerScope)
  expect(otherAudience.ownerScope).not.toBe(initial.ownerScope)
})
