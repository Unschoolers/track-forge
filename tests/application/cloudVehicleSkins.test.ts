import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { studioSkinId } from '@/domain/progression/vehicleSkinId'

const firebird = { id: studioSkinId('red:firebird', 'a'.repeat(64)), label: 'Firebird' }
const older = { id: studioSkinId('red:firebird', 'b'.repeat(64)), label: 'Older art' }
const blue = { id: studioSkinId('blue:sky', 'c'.repeat(64)), label: 'Sky' }

async function signedIn(allowed = true) {
  const account = { userId: '1002', progress: null, cupPracticeAllowed: allowed }
  const transport = vi.fn<typeof fetch>(async () => Response.json(account))
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'test-token', clearCredentialState: async () => undefined,
  }, transport)
  await client.signIn()
  return { client, transport }
}

it('reads the owner catalog through authenticated pages and keeps newest revisions without granting inventory', async () => {
  const { client, transport } = await signedIn()
  const before = client.snapshot()
  transport.mockResolvedValueOnce(Response.json({ items: [firebird], nextCursor: '+1/=' }))
    .mockResolvedValueOnce(Response.json({ items: [], nextCursor: 'after' }))
    .mockResolvedValueOnce(Response.json({ items: [older, blue] }))
  await expect(client.vehicleSkinCatalog()).resolves.toEqual([firebird, blue])
  expect(transport).toHaveBeenNthCalledWith(3, 'https://game.example/api/trackforge/vehicle-skins?cursor=%2B1%2F%3D',
    expect.objectContaining({ method: 'GET', credentials: 'omit', headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer test-token' } }))
  expect(client.snapshot()).toBe(before)
})

it('does not request a catalog without Cup practice authority', async () => {
  const { client, transport } = await signedIn(false)
  await expect(client.vehicleSkinCatalog()).rejects.toThrow('Cup practice')
  expect(transport).toHaveBeenCalledTimes(1)
})

it('drops stale owner results during sign-out', async () => {
  const { client, transport } = await signedIn()
  let complete!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  const pending = client.vehicleSkinCatalog()
  await client.signOut()
  complete(Response.json({ items: [firebird], nextCursor: 'next' }))
  await expect(pending).rejects.toThrow('Account changed')
  expect(transport).toHaveBeenCalledTimes(2)
})

it('rejects invalid or cyclic pages without returning a partial catalog', async () => {
  const { client, transport } = await signedIn()
  for (const bad of [{ ...firebird, id: 'yellow:vintage' }, { ...firebird, label: ' ' }, { ...firebird, id: 'studio:red:test@bad' }]) {
    transport.mockResolvedValueOnce(Response.json({ items: [bad] }))
    await expect(client.vehicleSkinCatalog()).rejects.toThrow('Invalid vehicle skin')
  }
  transport.mockResolvedValueOnce(Response.json({ items: [firebird], nextCursor: 'loop' }))
    .mockResolvedValueOnce(Response.json({ items: [blue], nextCursor: 'loop' }))
  await expect(client.vehicleSkinCatalog()).rejects.toThrow('Repeated vehicle skin cursor')
})

it('does not issue a request when the Garage closes before discovery', async () => {
  const { client, transport } = await signedIn()
  const abort = new AbortController()
  abort.abort()
  await expect(client.vehicleSkinCatalog(abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(transport).toHaveBeenCalledTimes(1)
})
