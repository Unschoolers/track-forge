import type { RacerRef } from '@/domain/contentStudio/racers'
import { avatarAsset } from '@/domain/contentStudio/racers'
import type { RacerCardRarity } from '@/domain/progression/racerCards'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { racerArtwork, racerPortrait } from '@/presentation/racerArtwork'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'

function previewUrl(ref: RacerRef, week: number, slot: string): string {
  return `${TRACKFORGE_API_BASE}/trackforge/cup-racer-art/${week}/${encodeURIComponent(ref.id)}/${encodeURIComponent(ref.revision)}/${slot}`
}

function raritySlot(rarity: RacerCardRarity): string {
  return rarity.toLowerCase().replaceAll(' ', '-')
}

/** Cup previews are available before the reward is released to a player. */
export function cupRacerArtwork(ref: RacerRef, week: number, rarity: RacerCardRarity): string {
  const bundled = ref.bundledCards?.[rarity]
  return bundled ? racerArtwork(bundled.car, bundled.rarity) : previewUrl(ref, week, raritySlot(rarity))
}

export function cupRacerPortrait(ref: RacerRef, week: number, rarity: RacerCardRarity): string | undefined {
  const avatar = avatarAsset(ref, rarity)
  if ('starterId' in avatar) return starterAvatarArtwork(avatar.starterId)
  if ('car' in avatar) return racerPortrait(avatar.car, avatar.rarity)
  return previewUrl(ref, week, ref.avatarVariants?.[rarity] ? `avatar-${raritySlot(rarity)}` : 'avatar')
}
