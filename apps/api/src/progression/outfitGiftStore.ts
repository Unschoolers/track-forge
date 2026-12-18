import { canonicalOwnedOutfits } from '../../../../src/domain/progression/outfits.js'
import { grantVerifiedOutfit } from './progress.js'
import { cosmeticGiftStore } from './cosmeticGiftStore.js'
import { requireOutfitGiftRelease } from './outfitGiftRelease.js'
import { createOutfitGift, decodeOutfitGiftRequest, validateOutfitGift,
  type OutfitGiftRecord, type OutfitGiftRequest } from './outfitGiftRecord.js'

const store = cosmeticGiftStore<OutfitGiftRequest, OutfitGiftRecord>({
  kind: 'outfit-gift',
  decode: decodeOutfitGiftRequest,
  validate: validateOutfitGift,
  async authorize(config, userId, request, now) {
    const evidence = await requireOutfitGiftRelease(config, request, now)
    return createOutfitGift(userId, request, evidence, now)
  },
  matches: (saved, request) => saved.rewardKind === request.rewardKind && saved.rewardId === request.rewardId && saved.release === request.release,
  owns: (current, gift) => canonicalOwnedOutfits(current.ownedOutfits).includes(gift.rewardId),
  grant(current, gift) {
    const next = grantVerifiedOutfit(current, gift.rewardId)
    return [
      { op: 'set', path: '/ownedOutfits', value: next.ownedOutfits },
      { op: 'set', path: '/giftedAvatarRewards', value: [...(current.giftedAvatarRewards ?? []), gift.reward] },
    ]
  },
})

export const readOutfitGift = store.read
export const issueOutfitGift = store.issue
export const claimOutfitGift = store.claim
export const revokeOutfitGift = store.revoke
