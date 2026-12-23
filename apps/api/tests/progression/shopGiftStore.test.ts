import { beforeEach, expect, it, vi } from 'vitest'
import { createProgress } from '../../src/progression/progress.js'
import { claimShopGift, issueShopGift, revokeShopGift } from '../../src/progression/shopGiftStore.js'
import { readProgress } from '../../src/progression/repository.js'
import { readShopConfig } from '../../src/admin/shopConfig.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { DEFAULT_SHOP_CONFIG } from '../../../../src/domain/progression/shopOffers.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('../../src/admin/shopConfig.js', () => ({ readShopConfig: vi.fn() }))

const config = {} as ApiConfig
const userId = '111'
const key = 'a'.repeat(32)
const now = Date.UTC(2026, 11, 23)
const coins = { key, rewardKind: 'shop-coins', quantity: 75 } as const
const cosmetic = { key, rewardKind: 'shop-cosmetic', shopKey: { car: 'blue', item: 'chrome' } } as const
const player = { ...createProgress(userId, now), _etag: 'player-etag' }
const read = vi.fn()
const record = { id: `gift:${key}`, userId, kind: 'shop-gift', schemaVersion: 1, ttl: -1,
  issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued', _etag: 'gift-etag' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }) } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(readProgress).mockResolvedValue(player)
  vi.mocked(readShopConfig).mockResolvedValue(DEFAULT_SHOP_CONFIG)
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(true)
  read.mockResolvedValue({ resource: undefined })
})

it('rejects unbounded or player-controlled currency and extra evidence before issuing', async () => {
  for (const quantity of [0, -1, 1.5, 1001, '75', Infinity, Number.MAX_SAFE_INTEGER]) {
    await expect(issueShopGift(config, userId, { ...coins, quantity }, now)).rejects.toMatchObject({ status: 400 })
  }
  await expect(issueShopGift(config, userId, { ...cosmetic, offerRevision: 7 }, now)).rejects.toMatchObject({ status: 400 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
  await expect(issueShopGift(config, userId, coins, now)).resolves.toMatchObject({ status: 'issued', quantity: 75 })
  expect(readShopConfig).not.toHaveBeenCalled()
})

it('credits a legacy wallet with one revision change and returns the stored receipt on retry', async () => {
  read.mockResolvedValue({ resource: { ...record, ...coins } })
  await expect(claimShopGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'claimed', walletRevision: player.revision + 1 })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual({ operationType: 'Patch', id: 'progress', ifMatch: player._etag, resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    operations: [{ op: 'set', path: '/revision', value: player.revision + 1 },
      { op: 'set', path: '/shop', value: { coins: 75, owned: [], equipped: {} } }],
  } })
  expect(operations).toContainEqual(expect.objectContaining({ id: record.id, ifMatch: record._etag,
    resourceBody: expect.objectContaining({ operations: expect.arrayContaining([
      { op: 'set', path: '/walletRevision', value: player.revision + 1 },
    ]) }),
  }))
  read.mockResolvedValue({ resource: { ...record, ...coins, status: 'claimed', claimedAt: now + 1, walletRevision: player.revision + 1 } })
  await expect(claimShopGift(config, userId, key, now + 2)).resolves.toMatchObject({
    status: 'claimed', claimedAt: now + 1, walletRevision: player.revision + 1,
  })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it.each(['chrome', 'lightTrails'] as const)('pins %s release at issuance and returns an existing gift after delisting', async item => {
  const gift = { ...cosmetic, shopKey: { ...cosmetic.shopKey, item } }
  const offerRevision = 9
  vi.mocked(readShopConfig).mockResolvedValue({ ...DEFAULT_SHOP_CONFIG, revision: offerRevision })
  await expect(issueShopGift(config, userId, gift, now)).resolves.toMatchObject({ ...gift, offerRevision })
  vi.mocked(readShopConfig).mockResolvedValue({ ...DEFAULT_SHOP_CONFIG, listings: [] })
  await expect(issueShopGift(config, userId, { ...gift, key: 'b'.repeat(32) }, now)).rejects.toMatchObject({ status: 409 })
  read.mockResolvedValue({ resource: { ...record, ...gift, offerRevision } })
  await expect(issueShopGift(config, userId, gift, now + 1)).resolves.toMatchObject({ offerRevision })
  await expect(claimShopGift(config, userId, key, now + 2)).resolves.toMatchObject({ status: 'claimed' })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[1]?.[2]
  expect(operations).toContainEqual(expect.objectContaining({ id: 'progress', resourceBody: expect.objectContaining({
    operations: expect.arrayContaining([{ op: 'set', path: '/shop', value: { coins: 0, owned: [gift.shopKey], equipped: {} } }]),
  }) }))
})

it('resolves racing ownership without equipping or granting the cosmetic twice', async () => {
  read.mockResolvedValue({ resource: { ...record, ...cosmetic, offerRevision: 3 } })
  vi.mocked(readProgress).mockResolvedValueOnce(player).mockResolvedValue({
    ...player, revision: player.revision + 1, _etag: 'purchase-etag',
    shop: { coins: 5, owned: [cosmetic.shopKey], equipped: {} },
  })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  await expect(claimShopGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'already-owned' })
  expect(vi.mocked(writePlayerOwnerBatch).mock.calls[1]?.[2]).toContainEqual(expect.objectContaining({
    id: 'progress', ifMatch: 'purchase-etag', resourceBody: expect.objectContaining({
      operations: [{ op: 'set', path: '/revision', value: player.revision + 1 }],
    }),
  }))
})

it('prevents overflow, expiration and deletion and leaves no wallet write when revoking', async () => {
  read.mockResolvedValue({ resource: { ...record, ...coins } })
  vi.mocked(readProgress).mockResolvedValueOnce({ ...player, shop: { coins: Number.MAX_SAFE_INTEGER, owned: [], equipped: {} } })
  await expect(claimShopGift(config, userId, key, now + 1)).rejects.toMatchObject({ status: 409 })
  await expect(claimShopGift(config, userId, key, record.expiresAt)).rejects.toMatchObject({ status: 410 })
  vi.mocked(readProgress).mockResolvedValueOnce({ ...player, accountDeletionRequestedAt: now })
  await expect(claimShopGift(config, userId, key, now + 1)).rejects.toMatchObject({ status: 410 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
  await expect(revokeShopGift(config, userId, key, now + 2)).resolves.toMatchObject({ status: 'revoked', revokedAt: now + 2 })
  expect(vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]).toContainEqual(expect.objectContaining({
    id: 'progress', resourceBody: expect.objectContaining({
      operations: [{ op: 'set', path: '/revision', value: player.revision }],
    }),
  }))
})

it('returns the winning receipt after a simultaneous claim without a second grant', async () => {
  read.mockResolvedValueOnce({ resource: { ...record, ...coins } })
    .mockResolvedValueOnce({ resource: { ...record, ...coins, status: 'claimed', claimedAt: now + 1 } })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  const result = await claimShopGift(config, userId, key, now + 2)
  expect(result).toMatchObject({ status: 'claimed', claimedAt: now + 1 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it('acknowledges a simultaneous revocation without crediting the wallet', async () => {
  read.mockResolvedValueOnce({ resource: { ...record, ...coins } })
    .mockResolvedValueOnce({ resource: { ...record, ...coins, status: 'revoked', revokedAt: now + 1 } })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  await expect(claimShopGift(config, userId, key, now + 2)).rejects.toMatchObject({ status: 410 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it('rejects revision overflow before committing a gift', async () => {
  vi.mocked(readProgress).mockResolvedValue({ ...player, revision: Number.MAX_SAFE_INTEGER })
  read.mockResolvedValue({ resource: { ...record, ...coins } })
  await expect(claimShopGift(config, userId, key, now + 1)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})
