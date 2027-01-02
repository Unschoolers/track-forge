import { afterEach, expect, it, vi } from 'vitest'
import { listCreatorSuspensions, reverseCreatorSuspension } from '../../src/moderation/creatorSuspensions.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'

const { query, item, remove } = vi.hoisted(() => ({ query: vi.fn(), item: vi.fn(), remove: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({ items: { query }, item }) }))
const config = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'client' }
const key = 'a'.repeat(64)
const revision = '"item-1"'
afterEach(() => vi.resetAllMocks())

it('projects a bounded page in the existing suspension registry without raw data', async () => {
  const suspendedAt = 1770000000000
  const rows = Array.from({ length: 26 }, (_, index) => ({ id: index.toString(16).padStart(64, '0'),
    _etag: revision, _ts: suspendedAt / 1000, other: 'private' }))
  const pages = [rows]
  query.mockReturnValue({ hasMoreResults: () => pages.length > 0, fetchNext: async () => ({ resources: pages.shift() }) })
  const result = await listCreatorSuspensions(config, key)
  expect(result.items).toEqual(rows.slice(0, 25).map(({ id }) => ({ creatorKey: id, revision, suspendedAt })))
  expect(result.cursor).toBe(requireFixture(rows[24]).id)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({
    query: expect.stringContaining('c.id > @cursor'),
    parameters: expect.arrayContaining([{ name: '@cursor', value: key }]),
  }), { partitionKey: 'public-content-suspensions-v1', maxItemCount: 26 })
})

it('requires the exact current suspension ETag, never retries a stale revision unconditionally', async () => {
  item.mockReturnValue({ delete: remove })
  await expect(reverseCreatorSuspension(config, key, '*')).rejects.toMatchObject({ status: 400 })
  expect(item).not.toHaveBeenCalled()
  remove.mockRejectedValueOnce({ code: 412 })
  await expect(reverseCreatorSuspension(config, key, revision)).rejects.toMatchObject({ status: 409 })
  expect(remove).toHaveBeenCalledExactlyOnceWith({ accessCondition: { type: 'IfMatch', condition: revision } })
  expect(item).toHaveBeenCalledWith(key, 'public-content-suspensions-v1')
  remove.mockResolvedValueOnce({})
  await expect(reverseCreatorSuspension(config, key, '"item-2"')).resolves.toEqual([key, '"item-2"'])
  expect(remove).toHaveBeenLastCalledWith({ accessCondition: { type: 'IfMatch', condition: '"item-2"' } })
})
