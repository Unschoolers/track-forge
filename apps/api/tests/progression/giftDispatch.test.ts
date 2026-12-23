import { beforeEach, expect, it, vi } from 'vitest'
import { VINTAGE_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { createVehicleGift } from '../../src/progression/vehicleGiftRecord.js'
import { createOutfitGift } from '../../src/progression/outfitGiftRecord.js'
import { createPaintGift } from '../../src/progression/paintGiftRecord.js'
import { issueVehicleGift, claimVehicleGift, revokeVehicleGift } from '../../src/progression/vehicleGiftStore.js'
import { issueOutfitGift, claimOutfitGift, revokeOutfitGift } from '../../src/progression/outfitGiftStore.js'
import { issuePaintGift, claimPaintGift, revokePaintGift } from '../../src/progression/paintGiftStore.js'
import { issueReactionGift, claimReactionGift, revokeReactionGift } from '../../src/progression/reactionGiftStore.js'
import { claimShopGift, issueShopGift, revokeShopGift } from '../../src/progression/shopGiftStore.js'
import { issueGift, claimGift, revokeGift, validateGiftRecord } from '../../src/progression/giftDispatch.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/vehicleGiftStore.js', () => ({
  issueVehicleGift: vi.fn(), claimVehicleGift: vi.fn(), revokeVehicleGift: vi.fn(),
}))
vi.mock('../../src/progression/outfitGiftStore.js', () => ({
  issueOutfitGift: vi.fn(), claimOutfitGift: vi.fn(), revokeOutfitGift: vi.fn(),
}))
vi.mock('../../src/progression/paintGiftStore.js', () => ({
  issuePaintGift: vi.fn(), claimPaintGift: vi.fn(), revokePaintGift: vi.fn(),
}))
vi.mock('../../src/progression/reactionGiftStore.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/progression/reactionGiftStore.js')>(),
  issueReactionGift: vi.fn(), claimReactionGift: vi.fn(), revokeReactionGift: vi.fn(),
}))

vi.mock('../../src/progression/shopGiftStore.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/progression/shopGiftStore.js')>(),
  claimShopGift: vi.fn(), issueShopGift: vi.fn(), revokeShopGift: vi.fn(),
}))

const config = {} as ApiConfig
const userId = 'player'
const key = 'a'.repeat(32)
const now = Date.UTC(2026, 11, 17)
const digest = 'b'.repeat(64)
const vehicle = { key, skinId: VINTAGE_SKIN_ID, releaseWeek: PODIUM_CUP_START }
const outfit = { key, rewardKind: 'racer-card', rewardId: 'blue:s1-legendary', release: PODIUM_CUP_START } as const
const paint = { key, rewardKind: 'paint-can', color: 'cyan', quantity: 3 } as const
const reaction = { key, reactionId: 'trash-talk' }
const receipts = [
  { ...createVehicleGift(userId, vehicle, digest, now), _etag: 'etag' },
  { ...createOutfitGift(userId, outfit, { reward: { outfitId: outfit.rewardId, label: 'Legendary racer card', rarity: 'Legendary' }, digest }, now), _etag: 'etag' },
  { ...createPaintGift(userId, paint, now), _etag: 'etag' },
  { id: `gift:${key}`, key, userId, kind: 'reaction-gift', schemaVersion: 1, ttl: -1,
    reactionId: 'trash-talk', issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued', _etag: 'etag' },
]
const read = vi.fn()
const item = vi.fn(() => ({ read }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(cosmosContainer).mockReturnValue({ item } as unknown as ReturnType<typeof cosmosContainer>)
  read.mockReset()
})

it('routes every issuance shape with a normalized message and no client identity fields', async () => {
  await issueGift(config, userId, { rewardKind: 'vehicle-skin', ...vehicle, message: '  Hello  ' }, now)
  expect(issueVehicleGift).toHaveBeenCalledWith(config, userId, vehicle, now, 'Hello')
  await issueGift(config, userId, { rewardKind: 'reaction', ...reaction }, now)
  expect(issueReactionGift).toHaveBeenCalledWith(config, userId, reaction, now, undefined)
  await issueGift(config, userId, outfit, now)
  expect(issueOutfitGift).toHaveBeenCalledWith(config, userId, outfit, now, undefined)
  await issueGift(config, userId, paint, now)
  expect(issuePaintGift).toHaveBeenCalledWith(config, userId, paint, now, undefined)
  await issueGift(config, userId, { key, rewardKind: 'random-spray-can', quantity: 3 }, now)
  expect(issuePaintGift).toHaveBeenLastCalledWith(config, userId, { key, rewardKind: 'random-spray-can', quantity: 3 }, now, undefined)
  const avatar = { key, rewardKind: 'avatar', rewardId: 'red:winter', release: 'winter' }
  await issueGift(config, userId, avatar, now)
  expect(issueOutfitGift).toHaveBeenLastCalledWith(config, userId, avatar, now, undefined)
})

it('rejects malformed and unknown requests without issuing', async () => {
  for (const raw of [null, [], {}, { rewardKind: 'unknown', key }, { rewardKind: 'vehicle-skin', ...vehicle, userId: 'other' },
    { rewardKind: 'reaction', ...reaction, userId: 'other' }, { rewardKind: 'reaction', key, reactionId: 'unknown' },
    { ...paint, selection: {} }, { ...paint, message: 123 }, { ...outfit, release: 'wrong' }])
    await expect(issueGift(config, userId, raw, now)).rejects.toMatchObject({ status: 400 })
  expect(issueVehicleGift).not.toHaveBeenCalled()
  expect(issueOutfitGift).not.toHaveBeenCalled()
  expect(issuePaintGift).not.toHaveBeenCalled()
  expect(issueReactionGift).not.toHaveBeenCalled()
})

it('selects claim and revocation from the validated recipient receipt', async () => {
  const claims = [claimVehicleGift, claimOutfitGift, claimPaintGift, claimReactionGift]
  const revocations = [revokeVehicleGift, revokeOutfitGift, revokePaintGift, revokeReactionGift]
  for (const [index, receipt] of receipts.entries()) {
    read.mockResolvedValue({ resource: receipt })
    await claimGift(config, userId, key, now + 1)
    await revokeGift(config, userId, key, now + 1)
    expect(claims[index]).toHaveBeenCalledWith(config, userId, key, now + 1)
    expect(revocations[index]).toHaveBeenCalledWith(config, userId, key, now + 1)
  }
  expect(item).toHaveBeenCalledWith(`gift:${key}`, userId)
  expect(cosmosContainer).toHaveBeenCalledWith(config, 'players')
  expect(requireAccountNotDeleting).toHaveBeenCalledWith(config, userId)
})

it('rejects foreign, malformed, missing and unknown-kind receipts before dispatch', async () => {
  const gift = receipts[0]
  for (const raw of [null, [], { ...gift, userId: 'other' }, { ...gift, _etag: '' }, { ...gift, kind: 'unknown' }])
    expect(() => validateGiftRecord(raw, userId, key)).toThrow()
  read.mockResolvedValue({ resource: undefined })
  await expect(claimGift(config, userId, key, now)).rejects.toMatchObject({ status: 404 })
  await expect(revokeGift(config, userId, 'bad', now)).rejects.toMatchObject({ status: 400 })
  read.mockResolvedValue({ resource: { ...gift, kind: 'unknown' } })
  await expect(claimGift(config, userId, key, now)).rejects.toThrow('Invalid stored gift kind.')
  expect(claimVehicleGift).not.toHaveBeenCalled()
  expect(revokeVehicleGift).not.toHaveBeenCalled()
})

it('preserves adapter conflicts and storage errors', async () => {
  const conflict = Object.assign(new Error('Changed request'), { status: 409 })
  vi.mocked(issueVehicleGift).mockRejectedValueOnce(conflict)
  await expect(issueGift(config, userId, { rewardKind: 'vehicle-skin', ...vehicle }, now)).rejects.toBe(conflict)
  const unavailable = new Error('Storage unavailable')
  read.mockRejectedValueOnce(unavailable)
  await expect(claimGift(config, userId, key, now)).rejects.toBe(unavailable)
  expect(claimVehicleGift).not.toHaveBeenCalled()
})

it('never dispatches a v1 Shop claim, revocation or issuance', async () => {
  const request = { key, rewardKind: 'shop-coins', quantity: 75 }
  const gift = { id: `gift:${key}`, ...request, userId, kind: 'shop-gift', schemaVersion: 1, ttl: -1,
    issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued', _etag: 'etag' }
  read.mockResolvedValue({ resource: gift })
  await expect(claimGift(config, userId, key, now)).rejects.toMatchObject({ status: 404 })
  await expect(revokeGift(config, userId, key, now)).rejects.toMatchObject({ status: 404 })
  await expect(issueGift(config, userId, request, now)).rejects.toMatchObject({ status: 400 })
  expect(claimShopGift).not.toHaveBeenCalled()
  expect(revokeShopGift).not.toHaveBeenCalled()
  expect(issueShopGift).not.toHaveBeenCalled()
  await claimGift(config, userId, key, now, 2)
  await revokeGift(config, userId, key, now, 2)
  await issueGift(config, userId, request, now, 2)
  expect(claimShopGift).toHaveBeenCalledOnce()
  expect(revokeShopGift).toHaveBeenCalledOnce()
  expect(issueShopGift).toHaveBeenCalledOnce()
})

it('never dispatches a Light trails claim to an unsupported v2 client', async () => {
  const gift = { id: `gift:${key}`, key, rewardKind: 'shop-cosmetic', shopKey: { car: 'blue', item: 'lightTrails' }, offerRevision: 1,
    userId, kind: 'shop-gift', schemaVersion: 1, ttl: -1, issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued', _etag: 'etag' }
  read.mockResolvedValue({ resource: gift })
  await expect(claimGift(config, userId, key, now, { version: 2, includeLightTrails: false })).rejects.toMatchObject({ status: 404 })
  expect(claimShopGift).not.toHaveBeenCalled()
  await claimGift(config, userId, key, now, { version: 2, includeLightTrails: true })
  expect(claimShopGift).toHaveBeenCalledWith(config, userId, key, now)
})
