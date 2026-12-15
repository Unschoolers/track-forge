import type { AvatarReward } from '@/domain/progression/seasonalFeature'
import yellowLegendary from '@/assets/avatars/s1-yellow-legendary.webp'
import greenLegendary from '@/assets/avatars/s1-green-legendary.webp'
import redLegendary from '@/assets/avatars/s1-red-legendary.webp'
import blueLegendary from '@/assets/avatars/s1-blue-legendary.webp'
import { awardOutfit, RACER_CARD_RARITIES, racerCardOutfit, type RacerCardAward, type RacerCardRarity } from '@/domain/progression/racerCards'
import blue from '@/assets/avatars/s1-blue.webp'
import red from '@/assets/avatars/s1-red.webp'
import green from '@/assets/avatars/s1-green.webp'
import yellow from '@/assets/avatars/s1-yellow.webp'
import type { CarId } from '@/domain/carId'
import { equippedAvatar, equippedOutfit, type OutfitSelection } from '@/domain/progression/outfits'

import bluePortrait from '@/assets/avatars/portraits/s1-blue.webp'
import blueLegendaryPortrait from '@/assets/avatars/portraits/s1-blue-legendary.webp'
import redPortrait from '@/assets/avatars/portraits/s1-red.webp'
import redLegendaryPortrait from '@/assets/avatars/portraits/s1-red-legendary.webp'
import greenPortrait from '@/assets/avatars/portraits/s1-green.webp'
import greenLegendaryPortrait from '@/assets/avatars/portraits/s1-green-legendary.webp'
import yellowPortrait from '@/assets/avatars/portraits/s1-yellow.webp'
import yellowLegendaryPortrait from '@/assets/avatars/portraits/s1-yellow-legendary.webp'

const avatars: Record<CarId, string> = { blue, red, green, yellow }
const legendary = { blue: blueLegendary, red: redLegendary, green: greenLegendary, yellow: yellowLegendary }
export function racerArtwork(car: CarId, rarity?: RacerCardRarity): string {
  return rarity === 'Legendary' ? legendary[car] : avatars[car]
}
const portraits: Record<CarId, string> = { blue: bluePortrait, red: redPortrait, green: greenPortrait, yellow: yellowPortrait }
const legendaryPortraits: Record<CarId, string> = { blue: blueLegendaryPortrait, red: redLegendaryPortrait, green: greenLegendaryPortrait, yellow: yellowLegendaryPortrait }

export function racerPortrait(car: CarId, rarity?: RacerCardRarity): string {
  return rarity === 'Legendary' ? legendaryPortraits[car] : portraits[car]
}

/** One account-wide display racer, independent of the car being driven. */
export function menuRacerAvatar(progress: { readonly ownedOutfits?: readonly string[]; readonly equippedOutfits?: OutfitSelection; readonly avatarRewards?: readonly AvatarReward[] } | null | undefined): { car: CarId; rarity: RacerCardRarity } | undefined {
  const selected = equippedAvatar(progress?.equippedOutfits, progress?.ownedOutfits ?? [])
  if (!selected) return undefined
  const { car, outfitId } = selected
  const rarity = RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === outfitId)
    ?? progress?.avatarRewards?.find(reward => reward.outfitId === outfitId)?.rarity
  return rarity ? { car, rarity } : undefined
}

export function menuRacer(progress: Parameters<typeof menuRacerAvatar>[0]): { car: CarId; artwork: string } | undefined {
  const avatar = menuRacerAvatar(progress)
  return avatar ? { car: avatar.car, artwork: racerArtwork(avatar.car, avatar.rarity) } : undefined
}

export function equippedRacerRank(car: CarId, progress: {
  readonly ownedOutfits?: readonly string[]
  readonly equippedOutfits?: OutfitSelection
  readonly racerCards?: readonly RacerCardAward[]
} | null | undefined): number | undefined {
  const outfit = equippedOutfit(progress?.equippedOutfits, car, progress?.ownedOutfits ?? [])
  let best: number | undefined
  for (const award of progress?.racerCards ?? []) {
    if (awardOutfit(award) === outfit && (best === undefined || award.rank < best)) best = award.rank
  }
  return best
}
