import { expect, it, vi } from 'vitest'
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ readCurrentPartitionItem: vi.fn() }))
import { admitGuestRequest, type GuestAdmissionStore } from '../../src/auth/guestAdmission.js'

function memoryStore() {
  let current: { nextAt: number; etag: string } | null = null
  let version = 0
  const store: GuestAdmissionStore = {
    async read() { return current ? { ...current } : null },
    async create(nextAt) { if (current) return false; current = { nextAt, etag: String(++version) }; return true },
    async replace(nextAt, etag) { if (!current || current.etag !== etag) return false; current = { nextAt, etag: String(++version) }; return true },
  }
  return store
}

it('bounds bursts globally and replenishes at a steady rate', async () => {
  const store = memoryStore()
  for (let i = 0; i < 20; i++) await admitGuestRequest(store, 0)
  await expect(admitGuestRequest(store, 0)).rejects.toMatchObject({ status: 429 })
  await admitGuestRequest(store, 3000)
  await expect(admitGuestRequest(store, 3000)).rejects.toMatchObject({ status: 429 })
})

it('charges repeated requests and concurrent callers against one shared budget', async () => {
  const store = memoryStore()
  const results = await Promise.allSettled(Array.from({ length: 40 }, () => admitGuestRequest(store, 1)))
  expect(results.filter(result => result.status === 'fulfilled').length).toBeLessThanOrEqual(20)
  expect(results.some(result => result.status === 'rejected')).toBe(true)
})

it('fails closed on invalid stored state, storage failure, and excessive contention', async () => {
  await expect(admitGuestRequest({ ...memoryStore(), read: async () => ({ nextAt: -1, etag: '1' }) }, 1)).rejects.toThrow()
  await expect(admitGuestRequest({ ...memoryStore(), read: async () => { throw new Error('storage unavailable') } }, 1)).rejects.toThrow('storage unavailable')
  await expect(admitGuestRequest({ ...memoryStore(), create: async () => false }, 1)).rejects.toMatchObject({ status: 503 })
})

it('does not grant more capacity if the clock moves backwards', async () => {
  const store = memoryStore()
  for (let i = 0; i < 20; i++) await admitGuestRequest(store, 10_000)
  await expect(admitGuestRequest(store, 0)).rejects.toMatchObject({ status: 429 })
})

it('uses one reserved Cosmos partition and conditional writes', async () => {
  const { guestAdmissionStore } = await import('../../src/auth/guestAdmission.js')
  const { cosmosContainer } = await import('../../src/infrastructure/cloudCosmos.js')
  const { readCurrentPartitionItem } = await import('../../src/infrastructure/partitionSessionFence.js')
  const read = vi.mocked(readCurrentPartitionItem)
  const create = vi.fn(async () => ({}))
  const replace = vi.fn(async () => ({}))
  const item = vi.fn(() => ({ replace }))
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create }, item } as unknown as ReturnType<typeof cosmosContainer>)
  read.mockResolvedValueOnce({ resource: { id: 'global-rate', userId: 'guest-admission-v1', kind: 'guest-admission', nextAt: 5, _etag: 'etag' } } as never)
  const store = guestAdmissionStore({ cosmosEndpoint: 'https://example.com', databaseId: 'test', googleClientId: 'test' })
  expect(await store.read()).toEqual({ nextAt: 5, etag: 'etag' })
  expect(read).toHaveBeenCalledWith(expect.anything(), 'userId', 'guest-admission-v1', 'global-rate')
  expect(await store.create(8)).toBe(true)
  expect(create).toHaveBeenCalledWith({ id: 'global-rate', userId: 'guest-admission-v1', kind: 'guest-admission', nextAt: 8 })
  expect(await store.replace(10, 'etag')).toBe(true)
  expect(item).toHaveBeenCalledWith('global-rate', 'guest-admission-v1')
  expect(replace).toHaveBeenCalledWith(expect.objectContaining({ nextAt: 10 }), { accessCondition: { type: 'IfMatch', condition: 'etag' } })
})
