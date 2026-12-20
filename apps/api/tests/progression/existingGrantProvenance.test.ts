import { describe, expect, it } from 'vitest'
import { VINTAGE_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { createRewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { createOutfitGift } from '../../src/progression/outfitGiftRecord.js'
import { createVehicleGift } from '../../src/progression/vehicleGiftRecord.js'
import { existingGiftRewardGrant, type ExistingCosmeticGift } from '../../src/progression/existingGrantProvenance.js'

const userId = 'player'
const now = 100
const key = 'a'.repeat(32)
const digest = 'b'.repeat(64)
const vehicle = createVehicleGift(userId, { key, skinId: VINTAGE_SKIN_ID, releaseWeek: PODIUM_CUP_START }, digest, now)
const outfit = createOutfitGift(userId, { key, rewardKind: 'racer-card', rewardId: 'blue:s1-legendary', release: PODIUM_CUP_START },
  { reward: { outfitId: 'blue:s1-legendary', label: 'Legendary racer card', rarity: 'Legendary' }, digest }, now)
const reaction = { id: `gift:${key}`, userId, key, kind: 'reaction-gift', schemaVersion: 1, ttl: -1,
  issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued', reactionId: 'trash-talk' } as const

describe('existingGiftRewardGrant', () => {
  it.each([
    [vehicle, 'skin', VINTAGE_SKIN_ID],
    [outfit, 'card', 'blue:s1-legendary'],
    [reaction, 'reaction', 'trash-talk'],
  ] as const)('projects a claimed %s receipt using its claim time', (gift, kind, rewardId) => {
    const claimed: ExistingCosmeticGift = { ...gift, _etag: 'etag', status: 'claimed', claimedAt: now + 1 }
    expect(existingGiftRewardGrant(userId, claimed)).toEqual(createRewardGrant({
      userId, sourceType: 'gift', sourceId: gift.id, grantedAt: now + 1, isTest: false,
      items: [{ rewardId, kind, quantity: 1 }],
    }))
  })

  it('excludes unclaimed and already-owned gifts', () => {
    const issued = { ...reaction, _etag: 'etag' }
    expect(existingGiftRewardGrant(userId, issued)).toBeUndefined()
    expect(existingGiftRewardGrant(userId, { ...issued, status: 'already-owned', claimedAt: now + 1 })).toBeUndefined()
    expect(existingGiftRewardGrant(userId, { ...issued, status: 'revoked', revokedAt: now + 1 })).toBeUndefined()
  })

  it('rejects wrong owners and invalid claim timestamps', () => {
    const claimed = { ...reaction, _etag: 'etag', status: 'claimed', claimedAt: now + 1 } as const
    expect(() => existingGiftRewardGrant('other', claimed)).toThrow('Invalid stored reaction gift.')
    expect(() => existingGiftRewardGrant(userId, { ...claimed, claimedAt: now - 1 })).toThrow('Invalid stored reaction gift.')
  })
})
