import { expect, it, vi } from 'vitest'
import { DeviceSessionClient, SessionRejected, SessionUnavailable, type DeviceSessionStorage } from '@/application/progression/deviceSession'

const base = 'https://game.example/api'
const family = 'a'.repeat(32)
const access = `tf1a.${family}.${'a'.repeat(43)}`
const refresh = `tf1r.${family}.${'b'.repeat(43)}`
function fixture() {
  let raw: string | undefined
  let now = 0
  const storage: DeviceSessionStorage = {
    async read() { return raw },
    async write(data) { raw = data },
    async clear() { raw = undefined },
  }
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/exchange')) return Response.json({ userId: '123', accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 })
    if (String(url).endsWith('/refresh')) {
      expect(raw).toContain('pending')
      expect(raw).toContain(JSON.parse(String(init?.body)).nextRefreshToken)
      return Response.json({ userId: '123', accessExpiresAt: now + 3600000 })
    }
    if (String(url).endsWith('/logout')) return new Response(null, { status: 204 })
    return Response.json({ ok: true })
  })
  const create = () => new DeviceSessionClient(base, storage, transport, () => now)
  const calls = (route: string) => transport.mock.calls.filter(([url]) => String(url).endsWith(route))
  return { create, storage, transport, calls, advance: (ms: number) => { now += ms } }
}
it('restores after app restart and shares one renewal across concurrent calls', async () => {
  const { create, calls, advance } = fixture()
  const first = create()
  expect(await first.exchange('google', '123')).toBe(access)
  const restarted = create()
  const [a, b] = await Promise.all([restarted.restore('123'), restarted.restore('123')])
  expect(a).toBe(b)
  expect(a).toBe(access)
  expect(calls('/refresh')).toHaveLength(0)
  advance(3600000)
  const request = { headers: { Authorization: `Bearer ${a}` } }
  await Promise.all([restarted.fetch(`${base}/trackforge/inventory`, request), restarted.fetch(`${base}/trackforge/events`, request)])
  expect(calls('/refresh')).toHaveLength(1)
  expect(calls('/exchange')).toHaveLength(1)
})
it('keeps a pending rotation across restart and sends the identical request after lost acknowledgement', async () => {
  const { create, storage, transport, calls, advance } = fixture()
  await create().exchange('google', '123')
  advance(3600000)
  transport.mockRejectedValueOnce(new TypeError('network failure'))
  await expect(create().restore('123')).rejects.toBeInstanceOf(SessionUnavailable)
  expect(await storage.read()).toContain('pending')
  const reopened = create()
  expect(await reopened.restore('123')).toMatch(/^tf1a\./)
  expect(calls('/refresh')).toHaveLength(2)
  expect(calls('/refresh')[0]?.[1]?.body).toBe(calls('/refresh')[1]?.[1]?.body)
  expect(await storage.read()).not.toContain('pending')
})
it('never restores another account or falls back to Google after rejection', async () => {
  const { create, transport, calls, advance } = fixture()
  await create().exchange('google', '123')
  advance(3600000)
  const reopened = create()
  await expect(reopened.restore('456')).rejects.toThrow('Cloud account changed')
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(reopened.restore('123')).rejects.toBeInstanceOf(SessionRejected)
  expect(calls('/exchange')).toHaveLength(1)
})
it('supports legacy bearer only on an explicit unsupported response', async () => {
  const { create, transport, storage } = fixture()
  transport.mockResolvedValueOnce(Response.json({ code: 'sessions_unsupported' }, { status: 404 }))
  expect(await create().exchange('legacy-google')).toBe('legacy-google')
  expect(await storage.read()).toBeUndefined()
  transport.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(create().exchange('google')).rejects.toBeInstanceOf(SessionUnavailable)
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(create().exchange('google')).rejects.toBeInstanceOf(SessionRejected)
})
it('never replays unknown mutations and rejects stale credentials after logout', async () => {
  const { create, transport, calls, storage } = fixture()
  const client = create()
  await client.exchange('google', '123')
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  const request = { method: 'POST', headers: { Authorization: `Bearer ${access}` } }
  expect((await client.fetch(`${base}/trackforge/unknown`, request)).status).toBe(401)
  expect(calls('/unknown')).toHaveLength(1)
  expect(calls('/refresh')).toHaveLength(0)
  await client.signOut()
  expect(await storage.read()).toBeUndefined()
  expect(await client.restore('123')).toBeUndefined()
  expect((await client.fetch(`${base}/trackforge/unknown`, request)).status).toBe(401)
  expect(calls('/unknown')).toHaveLength(1)
  expect(calls('/logout')).toHaveLength(1)
})
it('clears local credentials when offline logout cannot confirm revocation', async () => {
  const { create, transport, storage } = fixture()
  const client = create()
  await client.exchange('google', '123')
  transport.mockRejectedValueOnce(new TypeError('offline'))
  await expect(client.signOut()).rejects.toBeInstanceOf(SessionUnavailable)
  expect(await storage.read()).toBeUndefined()
  expect(await client.restore('123')).toBeUndefined()
})

it('allows old backend discovery during rolling deployment but never downgrades an enabled backend', async () => {
  const { create, transport, storage } = fixture()
  transport.mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ userId: '123', authOnly: true, progress: null }))
  expect(await create().exchange('legacy-google', '123')).toBe('legacy-google')
  expect(await storage.read()).toBeUndefined()
  transport.mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ userId: '123', authOnly: true, progress: null, deviceSessionsEnabled: true }))
  await expect(create().exchange('google', '123')).rejects.toBeInstanceOf(SessionUnavailable)
  transport.mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ userId: '456', authOnly: true, progress: null }))
  await expect(create().exchange('google', '123')).rejects.toBeInstanceOf(SessionUnavailable)
})

it('renews once after definitive auth denial on an audited mutation, never after an ambiguous failure', async () => {
  const { create, transport, calls } = fixture()
  const client = create()
  await client.exchange('google', '123')
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  const request = { method: 'POST', headers: { Authorization: `Bearer ${access}` }, body: '{"choice":"factory"}' }
  expect((await client.fetch(`${base}/trackforge/paint`, request)).status).toBe(200)
  expect(calls('/refresh')).toHaveLength(1)
  expect(calls('/paint')).toHaveLength(2)
  expect(calls('/paint')[1]?.[1]?.body).toBe(request.body)
  expect(new Headers(calls('/paint')[1]?.[1]?.headers).get('Authorization')).not.toBe(`Bearer ${access}`)
  transport.mockRejectedValueOnce(new TypeError('lost response'))
  await expect(client.fetch(`${base}/trackforge/paint`, request)).rejects.toThrow('lost response')
  expect(calls('/paint')).toHaveLength(3)
  expect(calls('/refresh')).toHaveLength(1)
})

it('keeps a rejected refresh from replaying a denied mutation, and preserves Retry-After on transient renewal failure', async () => {
  const { create, transport, calls } = fixture()
  const client = create()
  await client.exchange('google', '123')
  const request = { method: 'POST', headers: { Authorization: `Bearer ${access}` } }
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '7' } }))
  const result = await client.fetch(`${base}/trackforge/claim`, request)
  expect(result.status).toBe(429)
  expect(result.headers.get('Retry-After')).toBe('7')
  expect(calls('/claim')).toHaveLength(1)
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  expect((await client.fetch(`${base}/trackforge/claim`, request)).status).toBe(401)
  expect(calls('/claim')).toHaveLength(1)
})


it('retains redacted native and refresh failures after recovery', async () => {
  const { create, transport, storage, advance } = fixture()
  await create().exchange('google-secret', '123')
  advance(3600000)
  const reopened = create()
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(reopened.restore('123')).rejects.toBeInstanceOf(SessionUnavailable)
  expect(reopened.diagnostics().recent).toContainEqual(expect.objectContaining({ stage: 'refresh', category: 'unavailable', status: 503 }))
  await reopened.restore('123')
  expect(reopened.diagnostics()).toMatchObject({ mode: 'device', accessExpiresAt: 7200000,
    lastFailure: { category: 'unavailable', status: 503 } })
  const exported = JSON.stringify(reopened.diagnostics())
  expect(exported).not.toContain('tf1')
  expect(exported).not.toContain('google-secret')
  vi.spyOn(storage, 'read').mockRejectedValueOnce(new Error('private native message'))
  await expect(reopened.restore('123')).rejects.toThrow('private native message')
  expect(reopened.diagnostics().recent).toContainEqual(expect.objectContaining({ stage: 'storage-read', category: 'failed' }))
  expect(JSON.stringify(reopened.diagnostics())).not.toContain('private native message')
})

it('requires a durable device session on desktop instead of falling back to a Google bearer', async () => {
  const { storage, transport, calls } = fixture()
  const client = new DeviceSessionClient(base, storage, transport, () => 0, false)
  transport.mockResolvedValueOnce(Response.json({ code: 'sessions_unsupported' }, { status: 404 }))
  await expect(client.exchange('desktop-google')).rejects.toBeInstanceOf(SessionUnavailable)
  expect(calls('/session')).toHaveLength(0)
  expect(await storage.read()).toBeUndefined()
})

it.each([
  { upstream: null, expected: 503 },
  { upstream: 403, expected: 403 },
  { upstream: 410, expected: 410 },
  { upstream: 500, expected: 503 },
])('maps renewal failure $upstream to HTTP $expected without replaying the denied write', async ({ upstream, expected }) => {
  const { create, transport, calls } = fixture()
  const client = create()
  await client.exchange('google', '123')
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  if (upstream === null) transport.mockRejectedValueOnce(new TypeError('offline'))
  else transport.mockResolvedValueOnce(new Response(null, { status: upstream }))
  const request = { method: 'POST', headers: { Authorization: `Bearer ${access}` } }
  expect((await client.fetch(`${base}/trackforge/claim`, request)).status).toBe(expected)
  expect(calls('/refresh')).toHaveLength(1)
  expect(calls('/claim')).toHaveLength(1)
})

it('exports only allowlisted server timings for the actual refresh request', async () => {
  const { create, transport, advance } = fixture()
  await create().exchange('google', '123')
  advance(3600000)
  transport.mockImplementationOnce(async () => {
    advance(4800)
    return Response.json({ userId: '123', accessExpiresAt: 7200000 }, {
      headers: { 'Server-Timing': 'session-read;dur=12, deletion-check;dur=18, session-replace;dur=24, refresh-total;dur=60, secret;desc="private", other;dur=9000' },
    })
  })
  const client = create()
  await client.restore('123')
  expect(client.diagnostics().lastRefreshTiming).toEqual({
    requestMs: 4800,
    serverMs: { 'session-read': 12, 'deletion-check': 18, 'session-replace': 24, 'refresh-total': 60 },
  })
  expect(JSON.stringify(client.diagnostics())).not.toContain('private')
})

it('handles an older backend without timing headers', async () => {
  const { create, advance } = fixture()
  await create().exchange('google', '123')
  advance(3600000)
  const client = create()
  await client.restore('123')
  expect(client.diagnostics().lastRefreshTiming).toEqual({ requestMs: 0, serverMs: {} })
})

it('migrates a legacy refresh-only secure record and reuses the newly rotated access token', async () => {
  const { create, storage, calls } = fixture()
  await storage.write(JSON.stringify({ userId: '123', refreshToken: refresh }))
  const restored = await create().restore('123')
  expect(restored).toMatch(/^tf1a\./)
  expect(await create().restore('123')).toBe(restored)
  expect(calls('/refresh')).toHaveLength(1)
})

it('renews a cached token rejected by the API after restart and persists the replacement', async () => {
  const { create, transport, calls } = fixture()
  await create().exchange('google', '123')
  const client = create()
  expect(await client.restore('123')).toBe(access)
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  const request = { headers: { Authorization: `Bearer ${access}` } }
  expect((await client.fetch(`${base}/trackforge/inventory`, request)).status).toBe(200)
  expect(calls('/refresh')).toHaveLength(1)
  const next = await create().restore('123')
  expect(next).not.toBe(access)
  expect(calls('/refresh')).toHaveLength(1)
})

it('does not reuse a cached credential from another token family', async () => {
  const { create, storage, calls } = fixture()
  await create().exchange('google', '123')
  await storage.write(JSON.stringify({ userId: '123', refreshToken: refresh, access: {
    userId: '123', accessToken: `tf1a.${'f'.repeat(32)}.${'a'.repeat(43)}`, accessExpiresAt: 3600000,
  } }))
  await expect(create().restore('123')).rejects.toThrow('Invalid stored device access')
  expect(calls('/refresh')).toHaveLength(0)
})

it('preserves a guest identity during restore and applies registered kind on a later rotation', async () => {
  const { create, storage, transport, advance } = fixture()
  const userId = `guest_${'a'.repeat(32)}`
  transport.mockResolvedValueOnce(Response.json({ userId, accountKind: 'guest', accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }))
  await create().exchange('google', userId)
  expect(JSON.parse((await storage.read()) ?? '{}')).toMatchObject({ userId, accountKind: 'guest' })
  await expect(create().restore('123')).rejects.toThrow('Cloud account changed')
  advance(3600000)
  transport.mockResolvedValueOnce(Response.json({ userId, accountKind: 'registered', accessExpiresAt: 7200000 }))
  await expect(create().restore(userId)).resolves.toMatch(/^tf1a\./)
  expect(JSON.parse((await storage.read()) ?? '{}')).toMatchObject({ userId, accountKind: 'registered' })
})

it('rejects a nonnumeric session response without an explicit valid account kind', async () => {
  const { create, transport, storage } = fixture()
  const userId = `guest_${'a'.repeat(32)}`
  transport.mockResolvedValueOnce(Response.json({ userId, accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }))
  await expect(create().exchange('google')).rejects.toThrow('Invalid device session response')
  expect(await storage.read()).toBeUndefined()
})

it('rejects a registered guest-derived identity reverting to guest on refresh', async () => {
  const { create, storage, transport, advance } = fixture()
  const userId = `guest_${'a'.repeat(32)}`
  transport.mockResolvedValueOnce(Response.json({ userId, accountKind: 'registered', accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }))
  await create().exchange('google', userId)
  advance(3600000)
  transport.mockResolvedValueOnce(Response.json({ userId, accountKind: 'guest', accessExpiresAt: 7200000 }))
  await expect(create().restore(userId)).rejects.toThrow('Invalid device session account kind transition')
  expect(JSON.parse((await storage.read()) ?? '{}')).toMatchObject({ userId, accountKind: 'registered', pending: expect.any(Object) })
  transport.mockResolvedValueOnce(Response.json({ userId, accountKind: 'registered', accessExpiresAt: 7200000 }))
  await expect(create().restore(userId)).resolves.toMatch(/^tf1a\./)
  expect(JSON.parse((await storage.read()) ?? '{}')).toMatchObject({ userId, accountKind: 'registered' })
})

it('acquires a guest session and preserves it when linking conflicts', async () => {
  const { create, storage, transport } = fixture()
  const client = create()
  const owner = `guest_${'1'.repeat(32)}`
  transport.mockResolvedValueOnce(Response.json({ userId: owner, accountKind: 'guest', accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }))
  expect(await client.acquireGuest('secret', owner)).toBe(access)
  expect(transport.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ secret: 'secret', expectedUserId: owner }))
  const previous = await storage.read()
  transport.mockResolvedValueOnce(new Response(null, { status: 409 }))
  await expect(client.linkGuest('google-id', owner, access)).rejects.toThrow('already linked')
  expect(await storage.read()).toBe(previous)
  expect(new Headers(transport.mock.calls[1]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${access}`)
  expect(transport.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ idToken: 'google-id' }))
  expect(await client.restore(owner)).toBe(access)
})

it('requires a same-owner registered session when linking succeeds', async () => {
  const { create, storage, transport } = fixture()
  const client = create()
  const owner = `guest_${'1'.repeat(32)}`
  const session = { userId: owner, accountKind: 'guest', accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }
  transport.mockResolvedValueOnce(Response.json(session))
  await client.acquireGuest('secret', owner)
  transport.mockResolvedValueOnce(Response.json({ ...session, accountKind: 'registered' }))
  expect(await client.linkGuest('google-id', owner, access)).toBe(access)
  expect(JSON.parse((await storage.read()) ?? '{}').accountKind).toBe('registered')
})

const choiceGuest = `guest_${'1'.repeat(32)}`
const comparison = {
  guest: { userId: choiceGuest, xp: 100, cans: 20, legendary: 1, revision: 4 },
  existing: { userId: '123', xp: 200, cans: 30, legendary: 2, revision: 8 },
}
function choiceSession(userId: string, accountKind: 'guest' | 'registered') {
  return { userId, accountKind, accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }
}
async function choiceFixture() {
  const f = fixture()
  const client = f.create()
  f.transport.mockResolvedValueOnce(Response.json(choiceSession(choiceGuest, 'guest')))
  await client.acquireGuest('secret', choiceGuest)
  f.transport.mockResolvedValueOnce(Response.json({ code: 'account_choice', comparison }, { status: 409 }))
  await expect(client.linkGuest('verified-google', choiceGuest, access)).rejects.toMatchObject({ comparison })
  return { ...f, client }
}

it.each(['guest', 'existing'] as const)('confirms the %s owner using the same Google proof', async choice => {
  const { client, storage, transport } = await choiceFixture()
  const selected = comparison[choice].userId
  transport.mockResolvedValueOnce(Response.json(choiceSession(selected, 'registered')))
  await expect(client.chooseGuestAccount(choiceGuest, access, choice, comparison)).resolves.toBe(access)
  expect(JSON.parse(String(transport.mock.calls[2]?.[1]?.body))).toEqual({ idToken: 'verified-google', choice, comparison })
  expect(JSON.parse((await storage.read()) ?? '{}')).toMatchObject({ userId: selected, accountKind: 'registered' })
  await expect(client.chooseGuestAccount(choiceGuest, access, choice, comparison)).rejects.toThrow('Account choice expired')
})

it('replaces the comparison on a stale conflict without changing the guest session', async () => {
  const { client, storage, transport } = await choiceFixture()
  const previous = await storage.read()
  const updated = { ...comparison, guest: { ...comparison.guest, revision: 5 } }
  transport.mockResolvedValueOnce(Response.json({ code: 'account_choice', comparison: updated }, { status: 409 }))
  await expect(client.chooseGuestAccount(choiceGuest, access, 'existing', comparison)).rejects.toMatchObject({ comparison: updated })
  expect(await storage.read()).toBe(previous)
  await expect(client.chooseGuestAccount(choiceGuest, access, 'existing', comparison)).rejects.toThrow('Account choice expired')
  transport.mockResolvedValueOnce(Response.json(choiceSession('123', 'registered')))
  await expect(client.chooseGuestAccount(choiceGuest, access, 'existing', updated)).resolves.toBe(access)
})

it('rejects malformed comparisons and never writes or caches them', async () => {
  const { create, storage, transport } = fixture()
  const client = create()
  transport.mockResolvedValueOnce(Response.json(choiceSession(choiceGuest, 'guest')))
  await client.acquireGuest('secret', choiceGuest)
  const previous = await storage.read()
  transport.mockResolvedValueOnce(Response.json({ code: 'account_choice', comparison: { ...comparison, guest: { ...comparison.guest, userId: `guest_${'2'.repeat(32)}` } } }, { status: 409 }))
  await expect(client.linkGuest('verified-google', choiceGuest, access)).rejects.toThrow('Invalid account choice')
  await expect(client.chooseGuestAccount(choiceGuest, access, 'guest', comparison)).rejects.toThrow('Account choice expired')
  expect(await storage.read()).toBe(previous)
})

it('rejects changed session ownership and clears pending proof on sign-out', async () => {
  const { client, transport } = await choiceFixture()
  const otherAccess = `tf1a.${'c'.repeat(32)}.${'a'.repeat(43)}`
  await expect(client.chooseGuestAccount(choiceGuest, otherAccess, 'guest', comparison)).rejects.toThrow('Account choice expired')
  await client.signOut()
  const requests = transport.mock.calls.length
  await expect(client.chooseGuestAccount(choiceGuest, access, 'guest', comparison)).rejects.toThrow('Account choice expired')
  expect(transport).toHaveBeenCalledTimes(requests)
})

it('rejects a session for the wrong selected owner without replacing the guest', async () => {
  const { client, storage, transport } = await choiceFixture()
  const previous = await storage.read()
  transport.mockResolvedValueOnce(Response.json(choiceSession(choiceGuest, 'registered')))
  await expect(client.chooseGuestAccount(choiceGuest, access, 'existing', comparison)).rejects.toThrow('Invalid device session')
  expect(await storage.read()).toBe(previous)
})

it('requests email challenges without credentials and restores only the expected owner', async () => {
  const { create, transport, calls, storage } = fixture()
  const client = create()
  transport.mockResolvedValueOnce(Response.json({ challengeId: 'challenge' }))
  await expect(client.requestEmailCode('driver@example.com')).resolves.toEqual({ challengeId: 'challenge' })
  expect(JSON.parse(String(calls('/email/start')[0]?.[1]?.body))).toEqual({ email: 'driver@example.com' })
  transport.mockResolvedValueOnce(Response.json({ userId: `guest_${'a'.repeat(32)}`, accountKind: 'registered',
    accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }))
  const owner = `guest_${'a'.repeat(32)}`
  await expect(client.verifyEmailCode('challenge', '012345', owner, undefined, true)).resolves.toBe(access)
  const init = calls('/email/verify')[0]?.[1]
  expect(JSON.parse(String(init?.body))).toEqual({ challengeId: 'challenge', code: '012345', expectedUserId: owner, existingOnly: true })
  expect(new Headers(init?.headers).has('Authorization')).toBe(false)
  expect(await storage.read()).toContain(owner)
})

it('rejects a different owner without overwriting the secure session', async () => {
  const { create, transport, storage } = fixture()
  const client = create()
  await client.exchange('google', '123')
  const before = await storage.read()
  transport.mockResolvedValueOnce(Response.json({ userId: '456', accountKind: 'registered',
    accessToken: access, refreshToken: refresh, accessExpiresAt: 3600000 }))
  await expect(client.verifyEmailCode('challenge', '123456', '123', undefined, true)).rejects.toThrow()
  expect(await storage.read()).toBe(before)
})
