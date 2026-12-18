import { createHash } from 'node:crypto'
import { RACER_CARD_FEATURES } from '../../../../src/domain/progression/racerCards.js'
import { seasonalAvatarReward } from '../../../../src/domain/progression/seasonalQuest.js'
import type { GiftingPolicy } from '../../../../src/domain/progression/gifting.js'
import { readSeasonalGiftFeatures } from './seasonal.js'
import { requireReleasedGiftCup } from './vehicleGiftRelease.js'
import { cardIdentity, type OutfitGiftRequest } from './outfitGiftRecord.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

function allowsGift(policy: GiftingPolicy): boolean {
  return policy !== 'not-giftable'
}
export async function requireOutfitGiftRelease(config: ApiConfig, request: OutfitGiftRequest, now: number) {
  if (request.rewardKind === 'racer-card') {
    const card = cardIdentity(request.rewardId)
    if (!card || !allowsGift(RACER_CARD_FEATURES[card.rarity].gifting))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid card gift.')
    const manifest = await requireReleasedGiftCup(config, request.release, now)
    if (manifest.racerReward || manifest.snapshot.car !== card.car) throw new HttpError(HTTP_STATUS.conflict, 'No matching released Cup card.')
    return { reward: { outfitId: request.rewardId, label: `${card.rarity} racer card`, rarity: card.rarity }, digest: manifest.revision }
  }
  const feature = readSeasonalGiftFeatures().find(item => item.id === request.release)
  if (!feature || !allowsGift(feature.gifting) || feature.definition.outfitId !== request.rewardId || feature.definition.endsAt > now)
    throw new HttpError(HTTP_STATUS.conflict, 'No matching released seasonal avatar.')
  return { reward: seasonalAvatarReward(feature.definition),
    digest: createHash('sha256').update(JSON.stringify(feature.definition)).digest('hex') }
}
