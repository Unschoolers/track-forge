import { beforeEach, expect, it, vi } from 'vitest'
import type { PlayerProgress } from './progress.js'
import { equipPaint, requireRevision } from './progress.js'
import { initializeProgress, readProgress, changeProgress, commitVerifiedOutfit } from './repository.js'
import { createPaintInventory } from '../../../src/domain/progression/carPaint.js'

const fake = vi.hoisted(() => {
  const documents = new Map<string, PlayerProgress & { _etag: string }>()
  let etag = 0
  const failure = (code: number) => Object.assign(new Error('Cosmos error'), { code })
  const item = (id: string, userId: string) => ({
    async read() {
      const value = documents.get(userId)
      if (id !== 'progress' || !value) throw failure(404)
      return { resource: structuredClone(value) }
    },
    async replace(next: PlayerProgress, options: { accessCondition: { condition: string } }) {
      const previous = documents.get(userId)
      if (!previous || previous._etag !== options.accessCondition.condition) throw failure(412)
      if (next.userId !== userId || id !== 'progress') throw Error('Partition mismatch')
      const value = { ...structuredClone(next), _etag: String(++etag) }
      documents.set(userId, value)
      return { resource: value }
    },
  })
  return { documents, item, create: async (next: PlayerProgress) => {
    if (documents.has(next.userId)) throw failure(409)
    const resource = { ...structuredClone(next), _etag: String(++etag) }
    documents.set(next.userId, resource)
    return { resource }
  } }
})
vi.mock('@azure/cosmos', () => ({
  CosmosClient: class {
    database() { return { container: () => ({ item: fake.item, items: { create: fake.create } }) } }
  },
}))
vi.mock('@azure/identity', () => ({ ManagedIdentityCredential: class {} }))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const now = Date.UTC(2026, 10, 29)
const legacy = { version: 3, balance: 1600, inventory: createPaintInventory(100) }
beforeEach(() => fake.documents.clear())

it('atomically initializes once and isolates account partitions', async () => {
  const [first, retry] = await Promise.all([
    initializeProgress(config, '111', now, legacy),
    initializeProgress(config, '111', now, { ...legacy, balance: 0, inventory: createPaintInventory() }),
  ])
  expect(first.ledger).toEqual(retry.ledger)
  expect(first.ledger.balance).toBe(1600)
  expect(await readProgress(config, '222')).toBeNull()
  await initializeProgress(config, '222', now)
  expect((await readProgress(config, '222'))?.ledger.balance).toBe(0)
  expect((await readProgress(config, '111'))?.ledger.balance).toBe(1600)
})

it('rejects one stale concurrent cosmetic command rather than double spending', async () => {
  await initializeProgress(config, '111', now, legacy)
  const choose = (choice: string) => changeProgress(config, '111', current => {
    requireRevision(current, { expectedRevision: 1 })
    return equipPaint(current, { car: 'blue', choice })
  })
  const results = await Promise.allSettled([choose('violet'), choose('silver')])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
  const stored = await readProgress(config, '111')
  expect(stored?.revision).toBe(2)
  expect(stored?.ledger.balance).toBe(1500)
})

it('merges concurrent verified grants using ETag retries without losing ownership', async () => {
  await initializeProgress(config, '111', now)
  await Promise.all([
    commitVerifiedOutfit(config, '111', 'red:season-one'),
    commitVerifiedOutfit(config, '111', 'blue:season-one'),
  ])
  await commitVerifiedOutfit(config, '111', 'red:season-one')
  const stored = await readProgress(config, '111')
  expect(stored?.ownedOutfits.sort()).toEqual(['blue:season-one', 'red:season-one'])
  expect(stored?.revision).toBe(3)
})
