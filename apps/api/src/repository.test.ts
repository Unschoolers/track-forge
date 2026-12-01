import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PlayerProgress } from './progress.js'
import { equipPaint, requireRevision } from './progress.js'
import { initializeProgress, readProgress, changeProgress, commitVerifiedOutfit, commitVerifiedActivity } from './repository.js'
import { createPaintInventory } from '../../../src/domain/progression/carPaint.js'

const fake = vi.hoisted(() => {
  const documents = new Map<string, PlayerProgress & { _etag: string }>()
  const receipts = new Map<string, Record<string, unknown>>()
  let etag = 0
  const failure = (code: number) => Object.assign(new Error('Cosmos error'), { code })
  const item = (id: string, userId: string) => ({
    async read() {
      const value = id === 'progress' ? documents.get(userId) : receipts.get(userId + ':' + id)
      if (!value) throw failure(404)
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
  const batch = async (operations: [{ resourceBody: Record<string, unknown> }, { resourceBody: PlayerProgress; ifMatch: string }], userId: string) => {
    const [create, replace] = operations
    const key = userId + ':' + create.resourceBody.id
    const current = documents.get(userId)
    if (receipts.has(key)) return { result: [{ statusCode: 409 }, { statusCode: 424 }] }
    if (!current || current._etag !== replace.ifMatch) return { result: [{ statusCode: 424 }, { statusCode: 412 }] }
    if (create.resourceBody.userId !== userId || replace.resourceBody.userId !== userId) throw Error('Partition mismatch')
    receipts.set(key, structuredClone(create.resourceBody))
    documents.set(userId, { ...structuredClone(replace.resourceBody), _etag: String(++etag) })
    return { result: [{ statusCode: 201 }, { statusCode: 200 }] }
  }
  return { documents, receipts, item, batch, create: async (next: PlayerProgress) => {
    if (documents.has(next.userId)) throw failure(409)
    const resource = { ...structuredClone(next), _etag: String(++etag) }
    documents.set(next.userId, resource)
    return { resource }
  } }
})
vi.mock('@azure/cosmos', () => ({
  CosmosClient: class {
    database() { return { container: () => ({ item: fake.item, items: { create: fake.create, batch: fake.batch } }) } }
  },
}))
vi.mock('@azure/identity', () => ({ ManagedIdentityCredential: class {} }))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const now = Date.UTC(2026, 10, 29)
const legacy = { version: 3, balance: 1600, inventory: createPaintInventory(100) }
beforeEach(() => { fake.documents.clear(); fake.receipts.clear() })
afterEach(() => vi.unstubAllEnvs())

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
  const winner = stored?.ledger.paintGarage?.blue?.owned
  expect(winner).toHaveLength(1)
  const cost = winner?.[0] === 'violet' ? 30 : 15
  expect(stored?.ledger.balance).toBe(1600 - cost)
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

const verifiedWin = (id: string, occurredAt = now) => ({ id, occurredAt, event: { kind: 'race', activities: ['finish', 'win'] } as const })
const season = { id: 'winter-test-v1', title: 'Test event', startsAt: now, endsAt: now + 14 * 86400000,
  activity: 'win', target: 2, outfitId: 'blue:winter-test' }

it('commits durable receipts and seasonal rewards atomically across concurrent requests', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')

  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', JSON.stringify([season]))
  await initializeProgress(config, '111', now)
  await Promise.all([
    commitVerifiedActivity(config, '111', now, verifiedWin('race-1')),
    commitVerifiedActivity(config, '111', now, verifiedWin('race-1')),
    commitVerifiedActivity(config, '111', now, verifiedWin('race-2')),
  ])
  const saved = await readProgress(config, '111')
  expect(saved?.revision).toBe(3)
  expect(saved?.seasonalProgress).toEqual([expect.objectContaining({ id: season.id, count: 2, completed: true })])
  expect(saved?.ownedOutfits).toEqual([season.outfitId])
  expect(fake.receipts.size).toBe(2)
  await commitVerifiedActivity(config, '111', now + 8 * 86400000, verifiedWin('race-1'))
  expect((await readProgress(config, '111'))?.revision).toBe(3)
  await expect(commitVerifiedActivity(config, '111', now + 86400000, verifiedWin('race-1', now + 86400000))).rejects.toThrow('different facts')
  await expect(commitVerifiedActivity(config, '111', now + 86400000, verifiedWin('old-race'))).rejects.toThrow('UTC day')
  expect(fake.receipts.size).toBe(2)
})

it('disables activity globally and uses the seasonal catalog when enabled', async () => {
  await initializeProgress(config, '111', now)
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  await expect(commitVerifiedActivity(config, '111', now, verifiedWin('race-1'))).rejects.toMatchObject({ status: 404 })
  expect(fake.receipts.size).toBe(0)
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')

  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  await commitVerifiedActivity(config, '111', now, verifiedWin('race-1'))
  expect((await readProgress(config, '111'))?.ownedOutfits).toEqual([])
  expect((await readProgress(config, '111'))?.ledger.daily.counts.win).toBe(1)
  expect(fake.receipts.size).toBe(1)
})
