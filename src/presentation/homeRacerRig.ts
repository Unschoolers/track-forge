import { equippedAvatar } from '@/domain/progression/outfits'
import { winterCard } from '@/domain/progression/winterCards'
import { menuRacerAvatar, selectedRacerAward } from './racerArtwork'

export type HomeRacerRigSource =
  | { readonly kind: 'bundled'; readonly key: string }
  | { readonly kind: 'uploaded'; readonly id: string; readonly revision: string }

function cupRig(car: string): HomeRacerRigSource {
  return { kind: 'bundled', key: `src/assets/avatars/s1-${car}-legendary.webp` }
}

/** Identify the actual equipped Legendary art, independent of the selected race car. */
export function homeRacerRigSource(progress: Parameters<typeof menuRacerAvatar>[0]): HomeRacerRigSource | undefined {
  const avatar = menuRacerAvatar(progress)
  if (avatar?.rarity !== 'Legendary') return undefined
  const selected = equippedAvatar(progress?.equippedOutfits, progress?.ownedOutfits ?? [])
  const winter = winterCard(selected?.outfitId)
  if (winter) return { kind: 'bundled', key: `src/assets/seasonal/winter-legends-2026/cards/legendary/${winter.car}.webp` }
  const ref = selectedRacerAward(progress?.racerCards, selected?.outfitId)?.racerReward
  if (!ref) return cupRig(avatar.car)
  const bundled = ref.bundledCards?.Legendary
  if (bundled) return bundled.rarity === 'Legendary' ? cupRig(bundled.car) : undefined
  return { kind: 'uploaded', id: ref.id, revision: ref.revision }
}
