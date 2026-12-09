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
import { CAR_IDS, type CarId } from '@/domain/carId'
import { equippedOutfit, podiumOutfit, type OutfitSelection } from '@/domain/progression/outfits'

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

export function equippedRacerArtwork(car: CarId, progress: { readonly ownedOutfits?: readonly string[]; readonly equippedOutfits?: OutfitSelection; readonly avatarRewards?: readonly AvatarReward[] } | null | undefined): string | undefined {
  const outfit = equippedOutfit(progress?.equippedOutfits, car, progress?.ownedOutfits ?? [])
  if (outfit === podiumOutfit(car)) return racerArtwork(car)
  const rarity = RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === outfit)
  const avatar = progress?.avatarRewards?.find(reward => reward.outfitId === outfit)
  return rarity ? racerArtwork(car, rarity) : avatar ? racerArtwork(car, avatar.rarity) : undefined
}

/** Home and startup share one display racer, independent of an unequipped race car. */
export function menuRacer(car: CarId, progress: Parameters<typeof equippedRacerArtwork>[1]): { car: CarId; artwork: string } | undefined {
  for (const candidate of [car, ...CAR_IDS.filter(id => id !== car)]) {
    const artwork = equippedRacerArtwork(candidate, progress)
    if (artwork) return { car: candidate, artwork }
  }
  return undefined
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
