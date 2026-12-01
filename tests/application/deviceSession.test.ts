import { expect, it, vi } from 'vitest'
import { DeviceSessionClient, SessionRejected, SessionUnavailable, type DeviceSessionStorage } from '@/application/progression/deviceSession'

const base = 'https://game.example/api'
const family = 'a'.repeat(32)
const access = 'tf1a.' + family + '.' + 'a'.repeat(43)
const refresh = 'tf1r.' + family + '.' + 'b'.repeat(43)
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
  expect(a).not.toBe(access)
  expect(calls('/refresh')).toHaveLength(1)
  advance(3600000)
  const request = { headers: { Authorization: 'Bearer ' + a } }
  await Promise.all([restarted.fetch(base + '/trackforge/inventory', request), restarted.fetch(base + '/trackforge/events', request)])
  expect(calls('/refresh')).toHaveLength(2)
  expect(calls('/exchange')).toHaveLength(1)
})
it('keeps a pending rotation across restart and sends the identical request after lost acknowledgement', async () => {
  const { create, storage, transport, calls } = fixture()
  await create().exchange('google', '123')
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
  const { create, transport, calls } = fixture()
  await create().exchange('google', '123')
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
it('does not replay rejected mutations and rejects stale credentials after logout', async () => {
  const { create, transport, calls, storage } = fixture()
  const client = create()
  await client.exchange('google', '123')
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  const request = { method: 'POST', headers: { Authorization: 'Bearer ' + access } }
  expect((await client.fetch(base + '/trackforge/paint', request)).status).toBe(401)
  expect(calls('/paint')).toHaveLength(1)
  expect(calls('/refresh')).toHaveLength(0)
  await client.signOut()
  expect(await storage.read()).toBeUndefined()
  expect(await client.restore('123')).toBeUndefined()
  expect((await client.fetch(base + '/trackforge/paint', request)).status).toBe(401)
  expect(calls('/paint')).toHaveLength(1)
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
