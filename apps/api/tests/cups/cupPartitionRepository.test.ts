import { beforeEach, expect, it, vi } from 'vitest'
import { createCupRepository } from '../../src/cups/cupPartitionRepository.js'
import { cupPartitionId, FIRST_PARTITIONED_CUP_WEEK, usesCupPartition } from '../../src/cups/cupStorageLocation.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

const config = {} as ApiConfig
const week = FIRST_PARTITIONED_CUP_WEEK
const cupId = `weekly-cup:${week}`
const document = { id: 'manifest', kind: 'manifest', title: 'Test Cup' }
const read = vi.fn()
const item = vi.fn()
const query = vi.fn()
const fetchAll = vi.fn()
const batch = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  item.mockReturnValue({ read })
  query.mockReturnValue({ fetchAll })
  vi.mocked(cosmosContainer).mockReturnValue({ item, items: { query, batch } } as unknown as ReturnType<typeof cosmosContainer>)
})

it('keeps nominal week identity stable and rejects legacy weeks before accessing cups', () => {
  expect(week).toBe(20815)
  expect(usesCupPartition(20808)).toBe(false)
  expect(usesCupPartition(week - 7)).toBe(false)
  expect(usesCupPartition(week)).toBe(true)
  expect(cupPartitionId(week + 7)).toBe(`weekly-cup:${week + 7}`)
  expect(() => usesCupPartition(week + 1)).toThrow('Invalid Cup storage week')
  expect(() => createCupRepository(config, week - 7)).toThrow('Historical Cup')
  expect(cosmosContainer).not.toHaveBeenCalled()
})

it('point reads a Cup document and propagates its observed session token to partition queries', async () => {
  const stored = { ...document, cupId, _etag: 'v1' }
  read.mockResolvedValue({ statusCode: 200, resource: stored, headers: { 'x-ms-session-token': 'token' } })
  fetchAll.mockResolvedValue({ resources: [stored] })
  const repository = createCupRepository(config, week)
  const observed = await repository.read<typeof document>('manifest')
  expect(observed).toEqual({ document: stored, etag: 'v1', sessionToken: 'token' })
  expect(cosmosContainer).toHaveBeenCalledWith(config, 'cups')
  expect(item).toHaveBeenCalledWith('manifest', cupId)
  const spec = { query: 'SELECT * FROM c WHERE c.kind = @kind', parameters: [{ name: '@kind', value: 'manifest' }] }
  await expect(repository.query(spec, { sessionToken: 'token', maxItemCount: 10 })).resolves.toEqual([stored])
  expect(query).toHaveBeenCalledWith(spec, { sessionToken: 'token', maxItemCount: 10, partitionKey: cupId })
  await expect(repository.query(spec, { sessionToken: '' })).rejects.toThrow('session token')
  expect(query).toHaveBeenCalledTimes(1)
})

it('distinguishes a missing item from invalid responses and denied access', async () => {
  const repository = createCupRepository(config, week)
  read.mockResolvedValueOnce({ statusCode: 404 })
  await expect(repository.read('manifest')).resolves.toBeUndefined()
  read.mockResolvedValueOnce({ statusCode: 200, resource: { ...document, cupId, _etag: 'v1' }, headers: {} })
  await expect(repository.read('manifest')).rejects.toThrow('missing session token')
  read.mockResolvedValueOnce({ statusCode: 200, resource: { ...document, cupId: 'wrong', _etag: 'v1' }, headers: { 'x-ms-session-token': 'token' } })
  await expect(repository.read('manifest')).rejects.toThrow('Invalid Cup partition read')
  read.mockRejectedValueOnce({ code: 403 })
  await expect(repository.read('manifest')).rejects.toEqual({ code: 403 })
})

it('commits only same-partition operations and requires ETags for mutations', async () => {
  const repository = createCupRepository(config, week)
  batch.mockResolvedValue({ result: [{ statusCode: 201 }, { statusCode: 200 }, { statusCode: 204 }] })
  const replacement = { ...document, id: 'lifecycle' }
  await expect(repository.commit([
    { kind: 'create', document },
    { kind: 'replace', document: replacement, etag: 'v1' },
    { kind: 'delete', id: 'old', etag: 'v2' },
  ])).resolves.toBe(true)
  expect(batch).toHaveBeenCalledWith([
    { operationType: 'Create', resourceBody: { ...document, cupId, ttl: -1 } },
    { operationType: 'Replace', id: 'lifecycle', ifMatch: 'v1', resourceBody: { ...replacement, cupId, ttl: -1 } },
    { operationType: 'Delete', id: 'old', ifMatch: 'v2' },
  ], cupId)
  await expect(repository.commit([{ kind: 'delete', id: 'old', etag: '' }])).rejects.toThrow('ETag')
  const foreign = { ...document, cupId: `weekly-cup:${week + 7}` }
  await expect(repository.commit([{ kind: 'create', document: foreign }])).rejects.toThrow('Cross-Cup')
  expect(batch).toHaveBeenCalledTimes(1)
})

it('rejects empty or oversized transactions before making a Cosmos call', async () => {
  const repository = createCupRepository(config, week)
  await expect(repository.commit([])).rejects.toThrow('operation count')
  await expect(repository.commit(Array.from({ length: 101 }, (_, i) => ({
    kind: 'create' as const, document: { ...document, id: String(i) },
  })))).rejects.toThrow('operation count')
  const large = { ...document, title: 'x'.repeat(1_900_000) }
  await expect(repository.commit([{ kind: 'create', document: large }])).rejects.toThrow('item exceeds')
  const part = { ...document, title: 'x'.repeat(1_000_000) }
  await expect(repository.commit([
    { kind: 'create', document: part }, { kind: 'create', document: { ...part, id: 'second' } },
  ])).rejects.toThrow('transaction exceeds')
  expect(batch).not.toHaveBeenCalled()
})

it('reports a definitive CAS conflict but does not replay ambiguous acknowledgements', async () => {
  const repository = createCupRepository(config, week)
  const writes = [{ kind: 'replace' as const, document, etag: 'v1' }]
  batch.mockResolvedValueOnce({ result: [{ statusCode: 412 }] })
  await expect(repository.commit(writes)).resolves.toBe(false)
  batch.mockRejectedValueOnce({ code: 409 })
  await expect(repository.commit(writes)).resolves.toBe(false)
  batch.mockRejectedValueOnce(new Error('Lost acknowledgement'))
  await expect(repository.commit(writes)).rejects.toThrow('Lost acknowledgement')
  batch.mockResolvedValueOnce({ result: [] })
  await expect(repository.commit(writes)).rejects.toThrow('transaction failed')
  expect(batch).toHaveBeenCalledTimes(4)
})
