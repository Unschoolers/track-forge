import type { CarId } from '../carId.js'
import { racerCardRarity, type RacerCardAward, type RacerCardRarity } from './racerCards.js'
import type { AvatarReward } from './seasonalFeature.js'
import { PODIUM_AVATAR_FEATURE, podiumOutfit, outfitCar } from './outfits.js'

interface RewardRevealBase {
  readonly car: CarId
  readonly rarity: RacerCardRarity
  readonly revealed: boolean
  readonly preview: boolean
}
export type RewardReveal = RewardRevealBase & (
  | { readonly kind: 'card'; readonly award: RacerCardAward }
  | { readonly kind: 'avatar'; readonly outfitId: string; readonly label: string; readonly artwork: 'podium' | 'racer' }
)

export function cardRewardReveal(award: RacerCardAward, preview = false): RewardReveal {
  return { kind: 'card', car: award.car, rarity: racerCardRarity(award.rank, award.entrants), revealed: award.revealed, preview, award }
}

export function podiumAvatarReveal(car: CarId, revealed: boolean, preview = false): RewardReveal {
  return { kind: 'avatar', car, rarity: PODIUM_AVATAR_FEATURE.definition.rarity, revealed, preview,
    outfitId: podiumOutfit(car), label: 'World Cup avatar', artwork: 'podium' }
}

/** Configured event outfits currently use the car's existing avatar artwork. */
export function seasonalAvatarReveal(avatar: AvatarReward, revealed: boolean, preview = false): RewardReveal {
  const car = outfitCar(avatar.outfitId)
  if (!car) throw new Error('Invalid avatar outfit: ' + avatar.outfitId)
  return { kind: 'avatar', car, ...avatar, revealed, preview, artwork: 'racer' }
}
