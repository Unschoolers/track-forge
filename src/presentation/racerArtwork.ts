import { BUNDLED_RACERS, driverId } from '@/domain/dialogue/identity'
import { winterCard } from '@/domain/progression/winterCards'
import { winterOutfitArtwork } from './winterArtwork'
import { avatarAsset, type RacerRef } from '@/domain/contentStudio/racers'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import type { AvatarReward } from '@/domain/progression/seasonalFeature'
import yellowLegendary from '@/assets/avatars/s1-yellow-legendary.webp'
import greenLegendary from '@/assets/avatars/s1-green-legendary.webp'
import redLegendary from '@/assets/avatars/s1-red-legendary.webp'
import blueLegendary from '@/assets/avatars/s1-blue-legendary.webp'
import { awardOutfit, RACER_CARD_RARITIES, racerCardOutfit, racerCardRarity, type RacerCardAward, type RacerCardRarity } from '@/domain/progression/racerCards'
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

export function racerRewardArtwork(ref: RacerRef, rarity: RacerCardRarity): string {
  const bundled = ref.bundledCards?.[rarity]
  if (bundled) return racerArtwork(bundled.car, bundled.rarity)
  const slot = rarity.toLowerCase().replace(' ', '-')
  return `${TRACKFORGE_API_BASE}/trackforge/racer-art/${encodeURIComponent(ref.id)}/${encodeURIComponent(ref.revision)}/${slot}`
}

export function racerRewardPortrait(ref: RacerRef, rarity: RacerCardRarity): string | undefined {
  const avatar = avatarAsset(ref, rarity)
  if ('starterId' in avatar) return starterAvatarArtwork(avatar.starterId)
  if ('car' in avatar) return racerPortrait(avatar.car, avatar.rarity)
  const slot = ref.avatarVariants?.[rarity] ? `avatar-${rarity.toLowerCase().replace(' ', '-')}` : 'avatar'
  return `${TRACKFORGE_API_BASE}/trackforge/racer-art/${encodeURIComponent(ref.id)}/${encodeURIComponent(ref.revision)}/${slot}`
}

/** Fall back to bundled art when remote art is unavailable. */
export function setRacerImage(image: HTMLImageElement, src: string, fallback: string): void {
  image.addEventListener('error', () => { image.src = fallback }, { once: true })
  image.src = src
}

/** Cards are distinct across racer revisions and rarity tiers. */
export function racerCardKey(award: RacerCardAward): string {
  const ref = award.racerReward
  return ref ? `${ref.id}:${ref.revision}:${racerCardRarity(award.rank, award.entrants)}` : awardOutfit(award)
}

export function selectedRacerAward(awards: readonly RacerCardAward[] | undefined, outfitId: string | undefined): RacerCardAward | undefined {
  return awards?.filter(award => award.revealed && awardOutfit(award) === outfitId).sort((a, b) => b.week - a.week)[0]
}

/** One account-wide display racer, independent of the car being driven. */
export function menuRacerAvatar(progress: { readonly ownedOutfits?: readonly string[]; readonly equippedOutfits?: OutfitSelection; readonly avatarRewards?: readonly AvatarReward[]; readonly racerCards?: readonly RacerCardAward[] } | null | undefined): { car: CarId; rarity: RacerCardRarity } | undefined {
  const selected = equippedAvatar(progress?.equippedOutfits, progress?.ownedOutfits ?? [])
  if (!selected) return undefined
  const { car, outfitId } = selected
  const rarity = winterCard(outfitId)?.rarity ?? RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === outfitId)
    ?? progress?.avatarRewards?.find(reward => reward.outfitId === outfitId)?.rarity
    ?? (() => { const card = selectedRacerAward(progress?.racerCards, outfitId); return card ? racerCardRarity(card.rank, card.entrants) : undefined })()
  return rarity ? { car, rarity } : undefined
}

export function menuRacer(progress: Parameters<typeof menuRacerAvatar>[0]): { car: CarId; artwork: string } | undefined {
  const avatar = menuRacerAvatar(progress)
  if (!avatar) return undefined
  const selected = equippedAvatar(progress?.equippedOutfits, progress?.ownedOutfits ?? [])
  const winter = winterOutfitArtwork(selected?.outfitId)
  if (winter) return { car: avatar.car, artwork: winter }
  const award = selectedRacerAward(progress?.racerCards, selected?.outfitId)
  return { car: avatar.car, artwork: award?.racerReward ? racerRewardArtwork(award.racerReward, avatar.rarity) : racerArtwork(avatar.car, avatar.rarity) }
}

export function homeRacerId(progress: Parameters<typeof menuRacer>[0], car: CarId): string {
  const selected = equippedAvatar(progress?.equippedOutfits, progress?.ownedOutfits ?? [])
  const award = selectedRacerAward(progress?.racerCards, selected?.outfitId)
  return driverId(award?.racerReward?.id ?? BUNDLED_RACERS[car])
}

export function equippedRacerRank(car: CarId, progress: {
  readonly ownedOutfits?: readonly string[]
  readonly equippedOutfits?: OutfitSelection
  readonly racerCards?: readonly RacerCardAward[]
} | null | undefined): number | undefined {
  const outfit = equippedOutfit(progress?.equippedOutfits, car, progress?.ownedOutfits ?? [])
  const selected = selectedRacerAward(progress?.racerCards, outfit)
  let best: number | undefined
  for (const award of progress?.racerCards ?? []) {
    if (award.revealed && awardOutfit(award) === outfit && selected && racerCardKey(award) === racerCardKey(selected) && (best === undefined || award.rank < best)) best = award.rank
  }
  return best
}
