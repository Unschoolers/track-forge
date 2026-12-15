import { beforeEach, expect, it, vi } from 'vitest'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { cosmosGhostContent, cosmosTrackMetadata } from '../../src/tracks/trackStorage.js'
import { digest, TrackBackups } from '../../src/tracks/trackBackup.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }

function fixture(partition: 'trackId' | 'ghostId') {
  const rows = new Map<string, Record<string, unknown>>()
  const create = vi.fn(async (row: Record<string, unknown>) => {
    const key = `${row[partition]}:${row.id}`
    if (rows.has(key)) throw { code: 409 }
    rows.set(key, structuredClone(row))
    return { resource: row }
  })
  const read = vi.fn(async (id: string, pk: string) => ({ resource: rows.get(`${pk}:${id}`) }))
  const query = vi.fn((_spec: unknown) => ({
    fetchNext: async () => ({ resources: [...rows.values()], continuationToken: undefined }),
  }))
  vi.mocked(cosmosContainer).mockReturnValue({
    items: { create, query },
    item: (id: string, pk: string) => ({ read: () => read(id, pk) }),
  } as unknown as ReturnType<typeof cosmosContainer>)
  return { rows, create, query }
}

beforeEach(() => vi.resetAllMocks())

it('stores metadata and payload together and never exposes payload in metadata responses', async () => {
  const { rows, create, query } = fixture('trackId')
  const content = JSON.stringify({ format: 'trackforge-track', formatVersion: 6,
    track: { id: 'local', name: 'Circuit', points: [{ x: 0, y: 0 }] } })
  const store = new TrackBackups(cosmosTrackMetadata(config))
  const saved = await store.save('111', content, 1)
  expect(create).toHaveBeenCalledTimes(1)
  expect(rows.size).toBe(1)
  expect([...rows.values()][0]).toMatchObject({ ...saved, payload: { encoding: 'gzip-base64-v1' } })
  expect(saved).not.toHaveProperty('payload')
  expect(await store.save('111', content, 2)).toEqual(saved)
  expect(create).toHaveBeenCalledTimes(1)
  expect(await store.restore('111', saved.trackId, saved.revision)).toBe(content)
  expect((await store.list('111')).items[0]).not.toHaveProperty('payload')
  expect(query.mock.calls[0]?.[0]).toMatchObject({ query: expect.not.stringContaining('c.payload') })
  expect(cosmosContainer).toHaveBeenCalledWith(config, 'tracks')
})

it('stores immutable compressed ghost documents and rejects digest mismatches', async () => {
  const { rows } = fixture('ghostId')
  const content = '{"frames":[1,2,3]}'
  const key = `${digest('owner/category')}/${digest(content)}.json`
  const store = cosmosGhostContent(config, 1000)
  await store.createOnly(key, content)
  await store.createOnly(key, content)
  expect(rows.size).toBe(1)
  expect(await store.read(key)).toBe(content)
  await expect(store.createOnly(key, 'changed')).rejects.toThrow('digest')
  await expect(store.read('../escape')).rejects.toThrow('key')
  expect(cosmosContainer).toHaveBeenCalledWith(config, 'ghosts')
})
