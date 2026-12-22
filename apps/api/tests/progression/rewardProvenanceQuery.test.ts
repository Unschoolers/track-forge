import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { existingGiftRewardGrant } from '../../src/progression/existingGrantProvenance.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { createRewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { VINTAGE_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { createVehicleGift } from '../../src/progression/vehicleGiftRecord.js'
import { createProgress } from '../../src/progression/progress.js'
import { listRewardProvenance, readShopWalletReconciliation, rewardProvenancePage } from '../../src/progression/rewardProvenanceQuery.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

const config = {} as ApiConfig
const userId = '111'
const filter = { userId }
const timestamp = Date.UTC(2026, 11, 25)
const transaction = { id: 'paint:quest:daily:10:finish', userId, kind: 'paint-transaction',
  schemaVersion: 1, economyVersion: 1, sequence: 3, timestamp,
  type: 'quest-reward', sourceId: 'quest:daily:10:finish', delta: { blue: 5 } }
const spin = { ...transaction, id: 'paint:event:forge:winter-legends-2026:2:free',
  type: 'live-event-reward', sourceId: 'event:forge:winter-legends-2026:2:free', delta: { blue: 1 } }
const gift = { ...createVehicleGift(userId, { key: 'a'.repeat(32), skinId: VINTAGE_SKIN_ID,
  releaseWeek: WEEKLY_CUP_START + 7 }, 'b'.repeat(64), timestamp), _etag: 'gift-etag',
  status: 'claimed', claimedAt: timestamp + 1 }
const query = vi.fn()
const fetchNext = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  query.mockReturnValue({ fetchNext })
  fetchNext.mockResolvedValue({ resources: [] })
})

it('projects actual positive paint and claimed cosmetic receipts without inventing rewards', () => {
  const items = rewardProvenancePage([transaction, gift], filter)
  expect(items).toHaveLength(2)
  expect(items[0]).toMatchObject({ userId, sourceType: 'quest', sourceId: transaction.sourceId,
    grantedAt: timestamp, isTest: false, items: [{ kind: 'paint', quantity: 5 }] })
  expect(items[1]).toMatchObject({ userId, sourceType: 'gift', sourceId: gift.id,
    grantedAt: timestamp + 1, isTest: false, items: [{ kind: 'skin', quantity: 1 }] })
  expect(items[1]).not.toHaveProperty('seasonId')
})

it('rejects malformed, foreign, duplicated, unclaimed and non-reward receipts', () => {
  expect(() => rewardProvenancePage([{ ...transaction, userId: '222' }], filter)).toThrow()
  expect(() => rewardProvenancePage([{ ...transaction, delta: { blue: -1 } }], filter)).toThrow()
  expect(() => rewardProvenancePage([{ ...transaction, id: 'paint:wrong' }], filter)).toThrow()
  expect(() => rewardProvenancePage([{ ...transaction, type: 'opening-balance' }], filter)).toThrow()
  expect(() => rewardProvenancePage([transaction, transaction], filter)).toThrow()
  expect(() => rewardProvenancePage([{ ...gift, status: 'issued' }], filter)).toThrow()
  expect(() => rewardProvenancePage(Array.from({ length: 26 }, () => transaction), filter)).toThrow()
})

it('filters seasons by exact provenance membership or exact Forge spin source prefix', async () => {
  fetchNext.mockResolvedValue({ resources: [spin] })
  const page = await listRewardProvenance(config, { userId, seasonId: 'winter-legends-2026' })
  expect(page.items[0]).toMatchObject({ seasonId: 'winter-legends-2026' })
  const [spec, options] = query.mock.calls[0] ?? []
  expect(options).toEqual({ partitionKey: userId, maxItemCount: 25 })
  expect(spec.query).toContain('c.seasonId = @season')
  expect(spec.query).toContain('STARTSWITH(c.sourceId, @spinPrefix)')
  expect(spec.parameters).toContainEqual({ name: '@spinPrefix', value: 'event:forge:winter-legends-2026:' })
  expect(spec.query).not.toContain('@vehicleGift')
  expect(() => rewardProvenancePage([transaction], { userId, seasonId: 'winter-legends-2026' })).toThrow()
})

it('keeps cursors scoped to the exact player, season and test setting', async () => {
  fetchNext.mockResolvedValueOnce({ resources: [], continuationToken: 'opaque-token' })
  const first = await listRewardProvenance(config, filter)
  if (!first.nextCursor) throw new Error('Missing continuation.')
  await expect(listRewardProvenance(config, { userId: '222', cursor: first.nextCursor })).rejects.toMatchObject({ status: 400 })
  await expect(listRewardProvenance(config, { userId, seasonId: 'winter', cursor: first.nextCursor })).rejects.toMatchObject({ status: 400 })
  await expect(listRewardProvenance(config, { userId, includeTest: true, cursor: first.nextCursor })).rejects.toMatchObject({ status: 400 })
  const second = await listRewardProvenance(config, { userId, cursor: first.nextCursor })
  expect(second.nextCursor).toBeUndefined()
  expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ query: expect.stringContaining('c.isTest = false') }),
    { partitionKey: userId, maxItemCount: 25, continuationToken: 'opaque-token' })
})

it('rejects malformed and non-advancing cursors and preserves empty continuation pages', async () => {
  await expect(listRewardProvenance(config, { userId, cursor: 'bad!' })).rejects.toMatchObject({ status: 400 })
  expect(query).not.toHaveBeenCalled()
  fetchNext.mockResolvedValue({ resources: [], continuationToken: 'same' })
  const first = await listRewardProvenance(config, filter)
  expect(first.items).toEqual([])
  if (!first.nextCursor) throw new Error('Missing continuation.')
  await expect(listRewardProvenance(config, { userId, cursor: first.nextCursor })).rejects.toThrow('did not advance')
})

it('requires explicit opt-in for test provenance', async () => {
  const page = await listRewardProvenance(config, { userId, includeTest: true })
  expect(page.includeTest).toBe(true)
  const [spec] = query.mock.calls[0] ?? []
  expect(spec.query).not.toContain('c.isTest = false')
})

it('validates new provenance and excludes test grants unless explicitly requested', () => {
  const production = createRewardGrant({ userId, sourceType: 'season-pass', sourceId: 'slot:1',
    seasonId: 'winter-legends-2026', grantedAt: timestamp, isTest: false,
    items: [{ rewardId: 'spin', kind: 'spin-right', quantity: 1 }] })
  const test = createRewardGrant({ userId, sourceType: 'season-pass', sourceId: 'slot:1',
    seasonId: 'winter-legends-2026', grantedAt: timestamp, isTest: true, testRunId: 'preview-1',
    items: [{ rewardId: 'spin', kind: 'spin-right', quantity: 1 }] })
  expect(rewardProvenancePage([production], filter)).toEqual([production])
  expect(() => rewardProvenancePage([test], filter)).toThrow('Unexpected test reward provenance.')
  expect(rewardProvenancePage([test], { userId, includeTest: true })).toEqual([test])
  expect(() => rewardProvenancePage([{ ...production, id: 'forged' }], filter)).toThrow()
})

it('bounds Shop reconciliation to one account and flags a moving progress snapshot', async () => {
  const progress = createProgress(userId, timestamp)
  const read = vi.fn().mockResolvedValueOnce({ resource: { ...progress, _etag: 'initial' } })
    .mockResolvedValueOnce({ resource: { ...progress, _etag: 'changed' } })
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }), items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  query.mockReturnValue({ fetchAll: async () => ({ resources: [] }) })
  expect(await readShopWalletReconciliation(config, userId)).toMatchObject({
    observedBalance: 0, complete: false, recordedPaidBalance: null, coverage: 'recorded-shop-operations-and-coin-gifts',
  })
  expect(query).toHaveBeenCalledWith(expect.objectContaining({
    query: expect.stringContaining('SELECT TOP 251'),
  }), { partitionKey: userId, maxItemCount: 251 })
})

it('returns no Shop balance for an account being deleted', async () => {
  const progress = { ...createProgress(userId, timestamp), accountDeletionRequestedAt: timestamp, _etag: 'deleting' }
  const read = async () => ({ resource: progress })
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }), items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  expect(await readShopWalletReconciliation(config, userId)).toBeNull()
  expect(query).not.toHaveBeenCalled()
})

const shopKey = 'c'.repeat(32)
const claimedCoins = { id: `gift:${shopKey}`, key: shopKey, userId, kind: 'shop-gift', rewardKind: 'shop-coins',
  quantity: 75, schemaVersion: 1, ttl: -1, issuedAt: timestamp, expiresAt: timestamp + INBOX_RETENTION_MS,
  claimedAt: timestamp + 1, status: 'claimed', _etag: 'gift-etag' } as const
const cosmeticKey = 'd'.repeat(32)
const claimedCosmetic = { id: `gift:${cosmeticKey}`, key: cosmeticKey, userId, kind: 'shop-gift', rewardKind: 'shop-cosmetic',
  shopKey: { car: 'blue', item: 'chrome' }, offerRevision: 3, schemaVersion: 1, ttl: -1,
  issuedAt: timestamp, expiresAt: timestamp + INBOX_RETENTION_MS, claimedAt: timestamp + 1,
  status: 'claimed', _etag: 'gift-etag' } as const

it('projects committed Shop gifts once with the canonical grant identity and exact reward', () => {
  const v2 = { userId, version: 2 } as const
  const [coins, cosmetic] = rewardProvenancePage([claimedCoins, claimedCosmetic], v2)
  expect(coins).toMatchObject({ userId, sourceType: 'gift', sourceId: claimedCoins.id,
    grantedAt: timestamp + 1, items: [{ rewardId: 'coins', kind: 'shop-coins', quantity: 75 }] })
  expect(cosmetic).toMatchObject({ userId, sourceType: 'gift', sourceId: claimedCosmetic.id,
    grantedAt: timestamp + 1, items: [{ rewardId: 'blue:chrome', kind: 'shop-cosmetic', quantity: 1 }] })
  expect(() => rewardProvenancePage([claimedCoins, claimedCoins], v2)).toThrow('Duplicate')
  expect(() => rewardProvenancePage([claimedCoins], filter)).toThrow()
  expect(() => rewardProvenancePage([claimedCosmetic], { ...v2, seasonId: 'winter' })).toThrow()
  expect(() => rewardProvenancePage([{ ...claimedCoins, quantity: 1001 }], v2)).toThrow()
  expect(() => rewardProvenancePage([{ ...claimedCosmetic, shopKey: { car: 'green', item: 'unknown' } }], v2)).toThrow()
})

it('omits Shop gifts whose wallet mutation never committed', () => {
  const { claimedAt, ...beforeClaim } = claimedCosmetic
  expect(existingGiftRewardGrant(userId, { ...claimedCosmetic, status: 'already-owned' })).toBeUndefined()
  expect(existingGiftRewardGrant(userId, { ...beforeClaim, status: 'revoked', revokedAt: claimedAt })).toBeUndefined()
  expect(existingGiftRewardGrant(userId, { ...beforeClaim, status: 'issued' })).toBeUndefined()
})

it('queries claimed Shop receipts only after opting in and separates legacy continuations', async () => {
  fetchNext.mockResolvedValueOnce({ resources: [], continuationToken: 'legacy-token' })
    .mockResolvedValueOnce({ resources: [claimedCoins], continuationToken: 'mixed-token' })
  const legacy = await listRewardProvenance(config, filter)
  const modern = await listRewardProvenance(config, { userId, version: 2 })
  expect(query.mock.calls[0]?.[0].query).not.toContain('@shopGift')
  expect(query.mock.calls[1]?.[0]).toMatchObject({
    query: expect.stringContaining('c.kind IN (@vehicleGift, @outfitGift, @reactionGift, @shopGift) AND c.status = @claimed'),
    parameters: expect.arrayContaining([{ name: '@shopGift', value: 'shop-gift' }]),
  })
  expect(modern.items[0]).toMatchObject({ sourceId: claimedCoins.id })
  if (!legacy.nextCursor || !modern.nextCursor) throw new Error('Expected both continuations.')
  await expect(listRewardProvenance(config, { userId, cursor: modern.nextCursor })).rejects.toMatchObject({ status: 400 })
  await expect(listRewardProvenance(config, { userId, cursor: legacy.nextCursor, version: 2 })).rejects.toMatchObject({ status: 400 })
})

it('reconciles only claimed coin gifts from the same bounded partition as purchases', async () => {
  const progress = { ...createProgress(userId, timestamp), revision: 2, _etag: 'rev-2',
    shop: { coins: claimedCoins.quantity, owned: [], equipped: {} } }
  const read = async () => ({ resource: progress })
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }), items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  query.mockReturnValue({ fetchAll: async () => ({ resources: [{ ...claimedCoins, walletRevision: 2 }] }) })
  expect(await readShopWalletReconciliation(config, userId)).toMatchObject({
    complete: true, coinsEarned: 0, coinsGifted: 75, coinGiftReceipts: 1,
    recordedPaidBalance: 75, unattributedCoins: 0, balanceDiscontinuities: 0,
  })
  expect(query).toHaveBeenCalledWith(expect.objectContaining({
    query: expect.stringContaining('c.kind = @shopGift AND c.rewardKind = @shopCoins AND c.status = @claimed'),
    parameters: expect.arrayContaining([
      { name: '@shopGift', value: 'shop-gift' }, { name: '@shopCoins', value: 'shop-coins' }, { name: '@claimed', value: 'claimed' },
    ]),
  }), { partitionKey: userId, maxItemCount: 251 })
})
