import { beforeEach, expect, it, vi } from 'vitest'
import { createProgress, publicProgress } from '../../src/progression/progress.js'
import { publicDriverProgress } from '../../src/progression/driverProgress.js'
import { claimReactionGift, issueReactionGift } from '../../src/progression/reactionGiftStore.js'
import { readProgress } from '../../src/progression/repository.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { decodeDriverProgress } from '../../../../src/domain/progression/driverXp.js'
import { DEFAULT_REACTION_LOADOUT, equippedReactions, replaceReactionSlot, ownsReaction } from '../../../../src/domain/progression/reactionLoadout.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))

const config = {} as ApiConfig
const userId = '111'
const now = Date.UTC(2026, 11, 17)
const key = 'a'.repeat(32)
const request = { key, reactionId: 'trash-talk' } as const
const player = { ...createProgress(userId, now), _etag: 'player-etag' }
const read = vi.fn()
const gift = { id: `gift:reaction:${key}`, userId, ...request, kind: 'reaction-gift',
  schemaVersion: 1, ttl: -1, issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued', _etag: 'gift-etag' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }) } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(readProgress).mockResolvedValue(player)
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(true)
  read.mockResolvedValue({ resource: undefined })
})

it('validates registered identities and binds retries to the original reward', async () => {
  await expect(issueReactionGift(config, userId, request, now)).resolves.toMatchObject({ ...request, status: 'issued' })
  await expect(issueReactionGift(config, userId, { key, reactionId: 'smile' }, now)).rejects.toMatchObject({ status: 400 })
  await expect(issueReactionGift(config, userId, { ...request, totalXp: 100 }, now)).rejects.toMatchObject({ status: 400 })
  read.mockResolvedValue({ resource: gift })
  await expect(issueReactionGift(config, userId, request, now)).resolves.toMatchObject({ reactionId: 'trash-talk' })
  await expect(issueReactionGift(config, userId, { key, reactionId: 'seriously' }, now)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it('claims independently of XP and preserves all driver state through public decoding', async () => {
  const driverProgress = { totalXp: 123, mastery: {}, legacyReactionLevel: 0, receipts: [],
    claimedLevels: [], rateEntries: [{ at: now, xp: 25 }], giftedReactionIds: ['seriously'] } as const
  vi.mocked(readProgress).mockResolvedValue({ ...player, driverProgress })
  read.mockResolvedValue({ resource: gift })
  await expect(claimReactionGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'claimed' })
  const updated = { ...driverProgress, giftedReactionIds: ['seriously', 'trash-talk'] as const }
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual({ operationType: 'Patch', id: 'progress', ifMatch: player._etag, resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    operations: [{ op: 'set', path: '/revision', value: player.revision + 1 },
      { op: 'set', path: '/driverProgress', value: updated }],
  } })
  const projected = publicDriverProgress(updated)
  const decoded = decodeDriverProgress(projected)
  expect(ownsReaction('trash-talk', decoded)).toBe(true)
  expect(ownsReaction('off-the-rails', decoded)).toBe(false)
  if (!decoded) throw new Error('Expected a valid driver snapshot.')
  expect(replaceReactionSlot(DEFAULT_REACTION_LOADOUT, 0, 'trash-talk', decoded)).toContain('trash-talk')
  expect(equippedReactions({ owner: userId, ids: ['trash-talk', ...DEFAULT_REACTION_LOADOUT.slice(1)] }, userId, decoded)[0]).toBe('trash-talk')
  expect(equippedReactions({ owner: userId, ids: ['off-the-rails', ...DEFAULT_REACTION_LOADOUT.slice(1)] }, userId, decoded)[0]).toBe('kiss')
  expect(publicProgress({ ...player, driverProgress: updated }).driverProgress.totalXp).toBe(123)
  expect(decodeDriverProgress({ ...projected, giftedReactionIds: ['trash-talk', 'trash-talk'] })).toBeUndefined()
  expect(decodeDriverProgress({ ...projected, giftedReactionIds: ['smile'] })).toBeUndefined()
})

it('does not write duplicate ownership and rejects invalid stored receipts', async () => {
  vi.mocked(readProgress).mockResolvedValue({ ...player, driverProgress: {
    totalXp: 0, mastery: {}, receipts: [], giftedReactionIds: ['trash-talk'],
  } })
  await expect(issueReactionGift(config, userId, request, now)).rejects.toMatchObject({ status: 409 })
  read.mockResolvedValue({ resource: gift })
  await expect(claimReactionGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'already-owned' })
  read.mockResolvedValue({ resource: { ...gift, reactionId: 'smile' } })
  await expect(claimReactionGift(config, userId, key, now + 1)).rejects.toThrow('Invalid stored reaction gift.')
})

it('rejects expired claims without writing progress', async () => {
  read.mockResolvedValue({ resource: gift })
  await expect(claimReactionGift(config, userId, key, now + INBOX_RETENTION_MS)).rejects.toMatchObject({ status: 410 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})
