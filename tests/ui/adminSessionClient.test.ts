// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { AdminSessionClient } from '@/ui/admin/adminSessionClient'
import type { AdminDeviceStore, RememberedAdminDevice } from '@/ui/admin/adminDeviceStore'

const id = 'admin-' + 'a'.repeat(32)
const initial = { id, accessToken: 'tfa1.' + id + '.initial', expiresAt: 3_000_000, accessExpiresAt: 100_000 }
function fixture() {
  let device: RememberedAdminDevice | undefined
  let now = 1000
  const store: AdminDeviceStore = {
    async load() { return device },
    async save(value) { device = value },
    async remove(id) { if (device?.id === id) device = undefined },
  }
  const send = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/exchange')) {
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer google-id-token' })
      return Response.json(initial)
    }
    const body = JSON.parse(String(init?.body))
    expect(body.id).toBe(id)
    expect(body.nonce).toMatch(/^[a-f0-9-]{36}$/)
    expect(body.signature).toMatch(/^[A-Za-z0-9_-]{86}$/)
    expect(init?.headers).not.toHaveProperty('Authorization')
    if (url.endsWith('/logout')) return new Response(null, { status: 204 })
    return Response.json({ ...initial, accessToken: 'tfa1.' + id + '.renewed', accessExpiresAt: now + 100000 })
  })
  const create = () => new AdminSessionClient('https://example.test', store, send, () => now)
  return { store, send, create, advance: (value: number) => { now = value } }
}
it('remembers only a non-exportable device key, restores after reload and renews access', async () => {
  const { store, send, create, advance } = fixture()
  const first = create()
  expect(await first.restore()).toBe(false)
  expect(await first.enroll('google-id-token')).toBe(true)
  const saved = await store.load()
  expect(saved?.privateKey.extractable).toBe(false)
  expect(saved).not.toHaveProperty('accessToken')
  expect(await first.token()).toBe(initial.accessToken)
  advance(1001)
  const reopened = create()
  expect(await reopened.restore()).toBe(true)
  expect(await reopened.token()).toContain('.renewed')
  advance(200000)
  await Promise.all([reopened.token(), reopened.token()])
  expect(send.mock.calls.filter(([url]) => String(url).endsWith('/refresh'))).toHaveLength(2)
  await reopened.logout()
  expect(await store.load()).toBeUndefined()
  expect(await create().restore()).toBe(false)
})
it('does not erase the remembered key after a failed server sign-out', async () => {
  const { store, send, create } = fixture()
  const client = create()
  await client.enroll('google-id-token')
  send.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(client.logout()).rejects.toMatchObject({ status: 503 })
  expect(await store.load()).toBeDefined()
})

it('keeps a valid remembered device on transient renewal failure', async () => {
  const { store, send, create } = fixture()
  await create().enroll('google-id-token')
  const client = create()
  send.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(client.restore()).rejects.toMatchObject({ status: 503 })
  expect(await store.load()).toBeDefined()
  expect(await client.restore()).toBe(true)
})
