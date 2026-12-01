import { afterEach, expect, it, vi } from 'vitest'
import { compactPersonalKey } from './personalCompaction.js'
import { cosmosContainer } from './cloudCosmos.js'
import { digest } from './trackBackup.js'
import { encodeContent } from './compressedContent.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
afterEach(() => vi.resetAllMocks())
// Vitest executes this module from src; production executes it from dist.
// Use the actual built policy, not a mock or a missing source-relative bundle.
const compiledPolicyUrl = new URL('../dist/apps/api/src/personal-sync-policy.mjs', import.meta.url)
const loadPackagedPolicy: NonNullable<Parameters<typeof compactPersonalKey>[5]> = () => import(compiledPolicyUrl.href)
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const owner = '111'
const partition = digest(JSON.stringify(['personal-sync', owner]))
const key = 'track|123|0|forward|blue|1'
const row = (time: number) => {
  const content = JSON.stringify({ car: 'blue', time, frames: [
    { t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
    { t: time, x: 1, y: 0, z: 0, angle: 0, structureRunId: null },
  ] })
  const hash = digest(content)
  return { id: digest(JSON.stringify(['ghost', key, hash])), ghostId: partition, key, hash, userId: owner,
    kind: 'personal-sync', createdAt: time, payload: encodeContent(content, 1_000_000), _etag: 'etag-' + time }
}
function fixture() {
  const best = row(8), slow = row(12)
  const rows = [best, slow]
  const batch = vi.fn(async (_operations: unknown, _partition: string) => ({ result: [{ statusCode: 200 }, { statusCode: 204 }] }))
  const query = vi.fn((_spec: unknown, _options: unknown) => ({ fetchAll: async () => ({
    resources: rows.map(row => ({ id: row.id, bytes: row.payload.bytes })),
  }) }))
  const item = vi.fn((id: string, pk: string) => ({ read: async () => ({
    resource: pk === partition ? rows.find(row => row.id === id) : undefined,
  }) }))
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query, batch }, item } as unknown as ReturnType<typeof cosmosContainer>)
  return { best, slow, rows, query, item, batch }
}
it('reports a dry run without any write, then commits the retained ghost and deletion in one batch', async () => {
  const f = fixture()
  const report = await compactPersonalKey(config, 'ghost', partition, key, false, loadPackagedPolicy)
  expect(report).toMatchObject({ examined: 2, removable: 1, removed: 0, createsSnapshot: false })
  expect(f.batch).not.toHaveBeenCalled()
  expect(f.query).toHaveBeenCalledWith(expect.objectContaining({ parameters: expect.arrayContaining([{ name: '@key', value: key }]) }), expect.objectContaining({ partitionKey: partition }))
  expect(await compactPersonalKey(config, 'ghost', partition, key, true, loadPackagedPolicy)).toMatchObject({ removed: 1 })
  expect(f.batch).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ operationType: 'Replace', id: f.best.id, ifMatch: f.best._etag }),
    { operationType: 'Delete', id: f.slow.id, ifMatch: f.slow._etag },
  ], partition)
})
it('reports a concurrent conflict without treating any deletion as committed', async () => {
  const f = fixture()
  f.batch.mockResolvedValueOnce({ result: [{ statusCode: 424 }, { statusCode: 412 }] })
  expect(await compactPersonalKey(config, 'ghost', partition, key, true, loadPackagedPolicy)).toMatchObject({ removable: 1, removed: 0, skipped: true })
})
it('rejects data from an unrelated account or corrupted content without a write', async () => {
  const f = fixture()
  f.rows[0]!.userId = '222'
  await expect(compactPersonalKey(config, 'ghost', partition, key, true, loadPackagedPolicy)).rejects.toThrow('Invalid compaction source')
  expect(f.batch).not.toHaveBeenCalled()
})
