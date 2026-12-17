import { expect, it, vi } from 'vitest'
import { exerciseItemLifecycle, itemConnectivityContainers, validCupIndexing, ItemConnectivityFailure } from '../../src/infrastructure/itemConnectivity.js'

function fixture() {
  type Store = Parameters<typeof exerciseItemLifecycle>[0]
  type Row = NonNullable<Awaited<ReturnType<Store['read']>>>
  let row: Row | null = null
  let etag = 0
  const store = {
    create: vi.fn<Store['create']>(async doc => {
      expect(doc.id).toBe('item-probe')
      expect(doc.userId).toMatch(/^diagnostic:[a-f0-9-]{36}$/)
      row = { ...doc, _etag: String(++etag) }
    }),
    read: vi.fn<Store['read']>(async (id, userId) => {
      if (row && (row.id !== id || row.userId !== userId)) throw Error('Wrong partition')
      return row
    }),
    replace: vi.fn<Store['replace']>(async (doc, expected) => {
      if (row?._etag !== expected || row.userId !== doc.userId) throw Error('Wrong ETag/partition')
      row = { ...doc, _etag: String(++etag) }
    }),
    remove: vi.fn<Store['remove']>(async (id, userId) => {
      if (row && (row.id !== id || row.userId !== userId)) throw Error('Wrong partition')
      row = null
    }),
  }
  return { store, remaining: () => row }
}
it('creates, reads, conditionally updates and verifies deletion of a synthetic item', async () => {
  const { store, remaining } = fixture()
  await exerciseItemLifecycle(store)
  expect(store.create).toHaveBeenCalledTimes(1)
  expect(store.replace).toHaveBeenCalledTimes(1)
  expect(store.read).toHaveBeenCalledTimes(3)
  expect(store.remove).toHaveBeenCalledTimes(1)
  expect(remaining()).toBeNull()
})
it('cleans up after failed reads or ambiguous creation without hiding the error', async () => {
  const { store, remaining } = fixture()
  store.read.mockRejectedValueOnce(Error('read failed'))
  await expect(exerciseItemLifecycle(store)).rejects.toThrow('read failed')
  expect(remaining()).toBeNull()
  store.create.mockRejectedValueOnce(Error('create acknowledgement lost'))
  await expect(exerciseItemLifecycle(store)).rejects.toThrow('acknowledgement lost')
  expect(store.remove).toHaveBeenCalledTimes(2)
})
it('fails visibly if deletion fails', async () => {
  const { store } = fixture()
  store.remove.mockRejectedValueOnce(Error('delete failed'))
  await expect(exerciseItemLifecycle(store)).rejects.toThrow('cleanup failed for diagnostic:')
})

it('preserves both operation and cleanup failures', async () => {
  const { store } = fixture()
  store.read.mockRejectedValueOnce(Error('read failed'))
  store.remove.mockRejectedValueOnce(Error('delete failed'))
  await expect(exerciseItemLifecycle(store)).rejects.toMatchObject({
    name: 'AggregateError',
    errors: [expect.objectContaining({ message: 'read failed' }),
      expect.objectContaining({ cause: expect.objectContaining({ message: 'delete failed' }) })],
  })
})

it('requires the cups probe independently of the existing sessions setting', () => {
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'false')
  try {
    expect(itemConnectivityContainers()).toEqual(['players', 'tracks', 'records', 'ghosts', 'inbox', 'cups'])
    vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
    expect(itemConnectivityContainers()).toEqual(['players', 'tracks', 'records', 'ghosts', 'sessions', 'inbox', 'cups'])
  } finally {
    vi.unstubAllEnvs()
  }
})

it('rejects absent, disabled or non-consistent Cup indexing', () => {
  expect(validCupIndexing(undefined)).toBe(false)
  expect(validCupIndexing({ automatic: false, indexingMode: 'consistent' })).toBe(false)
  expect(validCupIndexing({ automatic: true, indexingMode: 'none' })).toBe(false)
  expect(validCupIndexing({ automatic: true, indexingMode: 'consistent' })).toBe(true)
})

it('verifies stale conditional batch deletes are rejected and current deletes succeed', async () => {
  const { store, remaining } = fixture()
  const conditionalRemove = vi.fn(async (id: string, userId: string, etag: string) => {
    if (remaining()?._etag !== etag) return false
    await store.remove(id, userId)
    return true
  })
  await exerciseItemLifecycle({ ...store, conditionalRemove })
  expect(conditionalRemove).toHaveBeenCalledTimes(2)
  expect(remaining()).toBeNull()
})

it('fails the deployment probe when the service ignores the conditional delete ETag', async () => {
  const { store, remaining } = fixture()
  const conditionalRemove = vi.fn(async (id: string, userId: string) => {
    await store.remove(id, userId)
    return true
  })
  await expect(exerciseItemLifecycle({ ...store, conditionalRemove })).rejects.toThrow('stale delete ETag')
  expect(remaining()).toBeNull()
})

it('reports only safe deployment probe failure metadata', () => {
  const failure = new ItemConnectivityFailure('cups', 'readMetadata', {}, Object.assign(new Error('secret'), { statusCode: 403 }))
  expect(failure.diagnostics()).toMatchObject({ container: 'cups', stage: 'readMetadata', status: 403 })
  expect(JSON.stringify(failure.diagnostics())).not.toContain('secret')
})
