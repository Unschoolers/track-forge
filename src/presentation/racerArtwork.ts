import blue from '@/assets/avatars/s1-blue.webp'
import red from '@/assets/avatars/s1-red.webp'
import green from '@/assets/avatars/s1-green.webp'
import yellow from '@/assets/avatars/s1-yellow.webp'
import type { CarId } from '@/domain/carId'
import { equippedOutfit, podiumOutfit, type OutfitSelection } from '@/domain/progression/outfits'

const avatars: Record<CarId, string> = { blue, red, green, yellow }
export function racerArtwork(car: CarId): string { return avatars[car] }
export function equippedRacerArtwork(car: CarId, progress: { readonly ownedOutfits?: readonly string[]; readonly equippedOutfits?: OutfitSelection } | null | undefined): string | undefined {
  return equippedOutfit(progress?.equippedOutfits, car, progress?.ownedOutfits ?? []) === podiumOutfit(car) ? racerArtwork(car) : undefined
}
