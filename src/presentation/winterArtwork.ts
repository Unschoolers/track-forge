import type { CarId } from '@/domain/carId'
import type { WinterRarity } from '@/domain/progression/profileAvatarIdentity'
import { winterCard } from '@/domain/progression/winterCards'

// Bundle local URLs only. Browsers load the full-size artwork when the card is displayed.
const assets = import.meta.glob<string>('../../art/winter-legends-2026/{cards,avatars}/*/*.webp', { eager: true, import: 'default' })

function artwork(kind: 'cards' | 'avatars', car: CarId, rarity: WinterRarity): string {
  const name = car === 'yellow' ? 'yellow-purple' : car
  const url = assets[`../../art/winter-legends-2026/${kind}/${rarity.toLowerCase()}/${name}.webp`]
  if (!url) throw new Error('Missing Winter Legends artwork')
  return url
}

export function winterCardArtwork(car: CarId, rarity: WinterRarity): string {
  return artwork('cards', car, rarity)
}

export function winterPortrait(car: CarId, rarity: WinterRarity): string {
  return artwork('avatars', car, rarity)
}

export function winterOutfitArtwork(outfitId: string | undefined): string | undefined {
  const card = winterCard(outfitId)
  return card && winterCardArtwork(card.car, card.rarity)
}
