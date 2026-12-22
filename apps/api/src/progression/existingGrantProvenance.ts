import { shopGiftCatalogId } from '../../../../src/domain/progression/gifting.js'
import { createRewardGrant, type RewardGrant, type RewardGrantItem } from '../../../../src/domain/progression/rewardGrant.js'
import { validateOutfitGift, type StoredOutfitGift } from './outfitGiftRecord.js'
import { validateVehicleGift, type StoredVehicleGift } from './vehicleGiftRecord.js'
import { validateReactionGift, type ReactionGiftRecord } from './reactionGiftStore.js'

import { validateShopGift, type StoredShopGift } from './shopGiftStore.js'

export type ExistingCosmeticGift = StoredOutfitGift | StoredVehicleGift | (ReactionGiftRecord & { readonly _etag: string })

type ExistingGift = ExistingCosmeticGift | StoredShopGift

function giftItem(userId: string, gift: ExistingGift): RewardGrantItem {
  switch (gift.kind) {
    case 'vehicle-gift':
      validateVehicleGift(gift, userId, gift.key)
      return { rewardId: gift.skinId, kind: 'skin', quantity: 1 }
    case 'reaction-gift':
      validateReactionGift(gift, userId, gift.key)
      return { rewardId: gift.reactionId, kind: 'reaction', quantity: 1 }
    case 'shop-gift':
      validateShopGift(gift, userId, gift.key)
      return gift.rewardKind === 'shop-coins'
        ? { rewardId: 'coins', kind: gift.rewardKind, quantity: gift.quantity }
        : { rewardId: shopGiftCatalogId(gift.shopKey), kind: gift.rewardKind, quantity: 1 }
    case 'outfit-gift':
      validateOutfitGift(gift, userId, gift.key)
      return { rewardId: gift.rewardId, kind: gift.rewardKind === 'racer-card' ? 'card' : 'avatar', quantity: 1 }
  }
}

/** Project only a validated, claimed non-paint gift. Paint gifts use their paint receipt. */
export function existingGiftRewardGrant(userId: string, gift: ExistingGift): RewardGrant | undefined {
  const item = giftItem(userId, gift)
  if (gift.status !== 'claimed' || gift.claimedAt === undefined) return
  return createRewardGrant({ userId, sourceType: 'gift', sourceId: gift.id,
    grantedAt: gift.claimedAt, isTest: false, items: [item] })
}
