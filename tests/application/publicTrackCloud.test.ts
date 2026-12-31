import { expect, it, vi } from 'vitest'
import { CloudProgressClient, personalHash } from '@/application/progression/cloudProgress'

const identity = () => ({ requestCredential: vi.fn(async () => 'google-id-token'), clearCredentialState: vi.fn(async () => undefined) })
const account = () => Response.json({ userId: '1001', progress: null })
const digestId = 'a'.repeat(64)
const content = '{"name":"Test track"}'
const listing = async (body = content) => ({ trackId: digestId, revision: await personalHash(body), name: 'Test track', author: 'Driver', publishedAt: 1_800_000_000_000, isOwner: true })

it('publishes authenticated content and rejects an acknowledgement with the wrong digest', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  fetcher.mockResolvedValueOnce(Response.json(await listing()))
  await expect(client.publishPublicTrack('local-1', content, '2026-12-03')).resolves.toMatchObject({ revision: await personalHash(content) })
  expect(fetcher).toHaveBeenLastCalledWith('https://game.example/api/trackforge/tracks/public', expect.objectContaining({
    method: 'POST', credentials: 'omit', body: JSON.stringify({ localTrackId: 'local-1', content, policyVersion: '2026-12-03' }),
  }))
  fetcher.mockResolvedValueOnce(Response.json({ ...(await listing()), revision: 'b'.repeat(64) }))
  await expect(client.publishPublicTrack('local-1', content, '2026-12-03')).rejects.toThrow('checksum')
})

it('lists discovery metadata and downloads only content matching the advertised digest', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  fetcher.mockResolvedValueOnce(Response.json({ items: [{ ...(await listing()), shortCode: 'A0Z19', ghostTime: 73.5, tags: ['technical', 'drifting', 'jumps'] }], cursor: 'next' }))
  await expect(client.listPublicTracks('previous')).resolves.toMatchObject({ items: [{ trackId: digestId, shortCode: 'A0Z19', ghostTime: 73.5, tags: ['technical', 'drifting', 'jumps'] }], cursor: 'next' })
  expect(fetcher).toHaveBeenLastCalledWith('https://game.example/api/trackforge/tracks/public?cursor=previous', expect.anything())
  fetcher.mockResolvedValueOnce(Response.json({ ...(await listing()), isOwner: false, shortCode: 'A0Z19', content }))
  await expect(client.downloadPublicTrack(digestId)).resolves.toMatchObject({ content, shortCode: 'A0Z19' })
  fetcher.mockResolvedValueOnce(Response.json({ ...(await listing()), isOwner: false, content: 'tampered' }))
  await expect(client.downloadPublicTrack(digestId)).rejects.toThrow('checksum')
})

it('validates IDs and rejects account-stale responses', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  await expect(client.downloadPublicTrack('bad-id')).rejects.toThrow('Invalid public track ID')
  let resolve!: (response: Response) => void
  fetcher.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const pending = client.listPublicTracks()
  await client.signOut()
  resolve(Response.json({ items: [] }))
  await expect(pending).rejects.toThrow('Account changed')
})

it('does not publish under a different account if the user switches during hashing', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  const digest = vi.spyOn(crypto.subtle, 'digest')
  let release!: (value: ArrayBuffer) => void
  digest.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  try {
    const pending = client.publishPublicTrack('local-1', content, '2026-12-03')
    await client.signOut()
    fetcher.mockResolvedValueOnce(Response.json({ userId: '1004', progress: null }))
    await client.signIn()
    const requests = fetcher.mock.calls.length
    release(new Uint8Array(32).buffer)
    await expect(pending).rejects.toThrow('Account changed')
    expect(fetcher).toHaveBeenCalledTimes(requests)
  } finally { digest.mockRestore() }
})

it('validates bounded catalog previews without downloading track content', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  const preview = { environmentId: 'desert', closed: false, points: [{ x: 0, y: 0 }, { x: 1000, y: 500 }] }
  fetcher.mockResolvedValueOnce(Response.json({ items: [{ ...(await listing()), preview }] }))
  await expect(client.listPublicTracks()).resolves.toMatchObject({ items: [{ preview }] })
  fetcher.mockResolvedValueOnce(Response.json({ items: [{ ...(await listing()), preview: { ...preview, points: [{ x: 0, y: 0 }, { x: 1001, y: 0 }] } }] }))
  await expect(client.listPublicTracks()).rejects.toThrow('Invalid catalog preview point')
})

it('encodes search, sort and discovery filters in the API query and rejects owned downloads', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  fetcher.mockResolvedValueOnce(Response.json({ items: [] }))
  await client.listPublicTracks(undefined, 'top', 'A0Z19', { environment: 'desert', duration: 'medium', tag: ['high-speed', 'jumps'] })
  expect(fetcher).toHaveBeenLastCalledWith('https://game.example/api/trackforge/tracks/public?sort=top&q=A0Z19&environment=desert&duration=medium&tag=high-speed&tag=jumps', expect.anything())
  fetcher.mockResolvedValueOnce(Response.json({ ...(await listing()), content }))
  await expect(client.downloadPublicTrack(digestId)).rejects.toThrow('own publication')
})

it('rejects malformed server-issued discovery metadata', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  for (const metadata of [{ shortCode: 'lower' }, { ghostTime: 0 }, { tags: ['technical', 'technical'] }, { tags: ['made-up'] }]) {
    fetcher.mockResolvedValueOnce(Response.json({ items: [{ ...(await listing()), ...metadata }] }))
    await expect(client.listPublicTracks()).rejects.toThrow('discovery metadata')
  }
})
