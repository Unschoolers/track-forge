import { randomBytes } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { issueSession, rotateSession, revokeSession, sessionUser, sessionPrincipal, sessionStore, type SessionStore, type DeviceSession } from '../../src/auth/deviceSessions.js'

import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

function memoryStore() {
  let current: (DeviceSession & { _etag: string }) | null = null
  let revision = 0
  const store: SessionStore = {
    async create(row) { current = { ...row, _etag: String(++revision) } },
    async read(id) { return current?.id === id ? { ...current } : null },
    async replace(row, etag) {
      if (current?._etag !== etag) throw { statusCode: 412 }
      current = { ...row, _etag: String(++revision) }
    },
    async remove(id, etag) {
      if (current?.id !== id || current._etag !== etag) throw { statusCode: 412 }
      current = null
    },
  }
  return { store, snapshot: () => current }
}
const secret = () => randomBytes(32).toString('base64url')
function rotation(refreshToken: string) {
  const id = refreshToken.split('.')[1]
  return { refreshToken, nextRefreshToken: `tf1r.${id}.${secret()}`, nextAccessToken: `tf1a.${id}.${secret()}` }
}
it('issues an opaque session bound to the verified subject and stores hashes only', async () => {
  const { store, snapshot } = memoryStore()
  const issued = await issueSession(store, '123', 0)
  expect(await sessionUser(store, issued.accessToken, 1)).toBe('123')
  expect(JSON.stringify(snapshot())).not.toContain(issued.refreshToken.split('.')[2])
  expect(JSON.stringify(snapshot())).not.toContain(issued.accessToken.split('.')[2])
  await expect(sessionUser(store, issued.refreshToken, 1)).rejects.toMatchObject({ status: 401 })
  await expect(sessionUser(store, issued.accessToken, issued.accessExpiresAt)).rejects.toMatchObject({ status: 401 })
})
it('recovers an identical rotation after a lost response and rejects different reuse', async () => {
  const { store, snapshot } = memoryStore()
  const issued = await issueSession(store, '123', 0)
  const request = rotation(issued.refreshToken)
  const [first, duplicate] = await Promise.all([rotateSession(store, request, 100), rotateSession(store, request, 100)])
  expect(duplicate).toEqual(first)
  expect(await sessionUser(store, request.nextAccessToken, 101)).toBe('123')
  // In-flight requests with the previous access credential can finish until its expiry.
  expect(await sessionUser(store, issued.accessToken, 101)).toBe('123')
  await expect(rotateSession(store, rotation(issued.refreshToken), 102)).rejects.toMatchObject({ status: 401 })
  expect(snapshot()?.expiresAt).toBe(issued.expiresAt)
  await expect(rotateSession(store, rotation(request.nextRefreshToken), issued.expiresAt)).rejects.toMatchObject({ status: 401 })
})
it('revokes the entire device family, including previous access credentials', async () => {
  const { store, snapshot } = memoryStore()
  const issued = await issueSession(store, '123', 0)
  const request = rotation(issued.refreshToken)
  await rotateSession(store, request, 100)
  await expect(revokeSession(store, issued.refreshToken, 101)).rejects.toMatchObject({ status: 401 })
  await revokeSession(store, request.nextRefreshToken, 101)
  await revokeSession(store, request.nextRefreshToken, 102)
  expect(snapshot()).toBeNull()
  await expect(sessionUser(store, request.nextAccessToken, 103)).rejects.toMatchObject({ status: 401 })
  await expect(sessionUser(store, issued.accessToken, 103)).rejects.toMatchObject({ status: 401 })
})
it('rejects a cross-family rotation and allows only one competing rotation', async () => {
  const { store } = memoryStore()
  const issued = await issueSession(store, '123', 0)
  const first = rotation(issued.refreshToken), second = rotation(issued.refreshToken)
  await expect(rotateSession(store, { ...first, nextAccessToken: `tf1a.${'f'.repeat(32)}.${secret()}` }, 1)).rejects.toMatchObject({ status: 400 })
  const results = await Promise.allSettled([rotateSession(store, first, 1), rotateSession(store, second, 1)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
})

it('distinguishes absent device session from missing session storage', async () => {
  const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
  const readContainer = vi.fn(async () => ({ resource: { id: 'sessions' } }))
  const readItem = vi.fn(async () => { throw { statusCode: 404 } })
  vi.mocked(cosmosContainer).mockReturnValue({
    item: () => ({ read: readItem }), read: readContainer,
  } as unknown as ReturnType<typeof cosmosContainer>)
  const store = sessionStore(config)
  await expect(store.read('a'.repeat(32))).resolves.toBeNull()
  readContainer.mockRejectedValueOnce({ statusCode: 404 })
  await expect(store.read('a'.repeat(32))).rejects.toMatchObject({ statusCode: 404 })
})

it('keeps a guest owner stable across rotation and rejects a denied admission', async () => {
  const { store } = memoryStore()
  const guest = `guest_${'a'.repeat(32)}`
  const issued = await issueSession(store, guest, 0, 'guest')
  expect(await sessionUser(store, issued.accessToken, 1)).toBe(guest)
  const next = rotation(issued.refreshToken)
  await expect(rotateSession(store, next, 10, async () => { throw new Error('identity unavailable') }))
    .rejects.toThrow('identity unavailable')
  const refreshed = await rotateSession(store, next, 11, async (owner, kind) => { expect(owner).toBe(guest); expect(kind).toBe('guest') })
  expect(refreshed.userId).toBe(guest)
})


it('binds guest sessions to their issued kind across rotation and retries', async () => {
  const { store, snapshot } = memoryStore()
  const issued = await issueSession(store, `guest_${'b'.repeat(32)}`, 0, 'guest')
  expect((await sessionPrincipal(store, issued.accessToken, 1)).kind).toBe('guest')
  const request = rotation(issued.refreshToken)
  await rotateSession(store, request, 2)
  expect(snapshot()?.accountKind).toBe('guest')
  expect((await sessionPrincipal(store, request.nextAccessToken, 3)).kind).toBe('guest')
  await expect(rotateSession(store, request, 4, async (_, kind) => {
    if (kind !== 'registered') throw new Error('identity changed')
  })).rejects.toThrow('identity changed')
})

it('treats legacy sessions as registered without migrating their stored shape', async () => {
  const { store, snapshot } = memoryStore()
  const issued = await issueSession(store, '123', 0)
  const id = issued.accessToken.split('.')[1]
  if (!id) throw new Error('Missing session id')
  const row = await store.read(id)
  if (!row) throw new Error('Missing session')
  const { _etag, accountKind: _, ...legacy } = row
  await store.replace(legacy, _etag)
  expect(await sessionPrincipal(store, issued.accessToken, 1)).toEqual({ userId: '123', kind: 'registered' })
  await rotateSession(store, rotation(issued.refreshToken), 2, async (_, kind) => expect(kind).toBe('registered'))
  expect(snapshot()?.accountKind).toBeUndefined()
})
