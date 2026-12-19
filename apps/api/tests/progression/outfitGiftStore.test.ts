import { readGuestIdentity, resolveAccountKind } from '../../src/auth/identityStore.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { createProgress, publicProgress, equipOutfit, equipProfileAvatar } from '../../src/progression/progress.js'
import { selectCupAvatar } from '../../src/cups/cupLeaderboardAvatars.js'
import { readProgress } from '../../src/progression/repository.js'
import { issueOutfitGift, claimOutfitGift } from '../../src/progression/outfitGiftStore.js'
import { createOutfitGift, type OutfitGiftRequest } from '../../src/progression/outfitGiftRecord.js'
import { requireOutfitGiftRelease } from '../../src/progression/outfitGiftRelease.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/auth/identityStore.js', () => ({ resolveAccountKind: vi.fn(), readGuestIdentity: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('../../src/progression/outfitGiftRelease.js', () => ({ requireOutfitGiftRelease: vi.fn() }))

const config = {} as ApiConfig
const userId = '111'
const now = Date.UTC(2026, 11, 17)
const key = 'a'.repeat(32)
const request: OutfitGiftRequest = { key, rewardKind: 'racer-card', rewardId: 'blue:s1-legendary', release: PODIUM_CUP_START }
const reward = { outfitId: request.rewardId, label: 'Legendary racer card', rarity: 'Legendary' } as const
const evidence = { reward, digest: 'b'.repeat(64) }
const gift = { ...createOutfitGift(userId, request, evidence, now), _etag: 'gift-etag' }
const player = { ...createProgress(userId, now), _etag: 'player-etag' }
const read = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(resolveAccountKind).mockResolvedValue('registered')
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }) } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(readProgress).mockResolvedValue(player)
  vi.mocked(requireOutfitGiftRelease).mockResolvedValue(evidence)
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(true)
  read.mockResolvedValue({ resource: undefined })
})

it('issues a card with immutable reward identity and refuses a changed request', async () => {
  await expect(issueOutfitGift(config, userId, request, now)).resolves.toMatchObject({ rewardKind: 'racer-card', reward, status: 'issued' })
  read.mockResolvedValue({ resource: gift })
  await expect(issueOutfitGift(config, userId, { ...request, rewardId: 'blue:s1-rare' }, now)).rejects.toMatchObject({ status: 409 })
  await expect(issueOutfitGift(config, userId, { ...request, rewardId: 'blue:world-cup-racer' }, now)).rejects.toMatchObject({ status: 400 })
  await expect(issueOutfitGift(config, userId, { ...request, rewardKind: 'avatar', release: 'winter' }, now)).rejects.toMatchObject({ status: 400 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it('grants cosmetic ownership and presentation metadata, never Cup rank, quest completion or XP', async () => {
  read.mockResolvedValue({ resource: gift })
  const result = await claimOutfitGift(config, userId, key, now + 1)
  expect(result).toMatchObject({ status: 'claimed', rewardKind: 'racer-card' })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual({
    operationType: 'Patch', id: 'progress', ifMatch: player._etag, resourceBody: {
      condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
      operations: [{ op: 'set', path: '/revision', value: player.revision + 1 },
        { op: 'set', path: '/ownedOutfits', value: [reward.outfitId] },
        { op: 'set', path: '/giftedAvatarRewards', value: [reward] }],
    },
  })
  const owned = { ...player, ownedOutfits: [reward.outfitId], giftedAvatarRewards: [reward] }
  const equipped = equipOutfit(owned, { car: 'blue', outfitId: reward.outfitId })
  expect(publicProgress(equipped)).toMatchObject({ avatarRewards: [reward], equippedOutfits: { blue: reward.outfitId } })
  expect(publicProgress(equipped).racerCards).toBeUndefined()
  expect(equipped.weeklyCupXp).toBeUndefined()
  expect(equipped.seasonalProgress).toBeUndefined()
  expect(selectCupAvatar(equipped)).toBeUndefined()
  const profiled = equipProfileAvatar(equipped, { avatarId: reward.outfitId })
  expect(selectCupAvatar(profiled)).toEqual({ car: 'blue', rarity: 'Legendary' })
  expect(profiled.equippedOutfits).toEqual(equipped.equippedOutfits)
})

it('keeps a legacy podium entitlement and refuses duplicate gifted ownership', async () => {
  vi.mocked(readProgress).mockResolvedValue({ ...player, ownedOutfits: ['blue:podium-racer'] })
  await expect(issueOutfitGift(config, userId, request, now)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
  read.mockResolvedValue({ resource: gift })
  await expect(claimOutfitGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'already-owned' })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual(expect.objectContaining({ id: 'progress', resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    operations: [{ op: 'set', path: '/revision', value: player.revision }],
  } }))
})

it('accepts an independently released seasonal avatar without inventing a seasonal quest result', async () => {
  const avatar = { outfitId: 'red:winter', label: 'Winter', rarity: 'Rare' } as const
  const command: OutfitGiftRequest = { key, rewardKind: 'avatar', rewardId: avatar.outfitId, release: 'winter' }
  const release = { reward: avatar, digest: evidence.digest }
  vi.mocked(requireOutfitGiftRelease).mockResolvedValue(release)
  await expect(issueOutfitGift(config, userId, command, now)).resolves.toMatchObject({ rewardKind: 'avatar', reward: avatar })
  read.mockResolvedValue({ resource: { ...createOutfitGift(userId, command, release, now), _etag: 'avatar-etag' } })
  await expect(claimOutfitGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'claimed', reward: avatar })
})

it('rejects guest issue and claim before any gift writes, but allows an upgraded owner', async () => {
  const guestId = `guest_${'a'.repeat(32)}`
  vi.mocked(resolveAccountKind).mockResolvedValue('guest')
  await expect(issueOutfitGift(config, guestId, request, now)).rejects.toMatchObject({ status: 403 })
  await expect(claimOutfitGift(config, guestId, key, now + 1)).rejects.toMatchObject({ status: 403 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
  vi.mocked(resolveAccountKind).mockResolvedValue('registered')
  vi.mocked(readGuestIdentity).mockResolvedValue({ id: 'guest-identity', userId: guestId, kind: 'registered', state: 'active', lastActiveAt: now, linkSubject: '111', _etag: 'identity-etag' })
  await expect(issueOutfitGift(config, guestId, request, now)).resolves.toMatchObject({ status: 'issued' })
})
