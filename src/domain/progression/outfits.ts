import type { SeasonalFeature } from './seasonalFeature.js'
import { CAR_IDS, isCarId, type CarId } from '../carId.js'

export type OutfitSelection = Readonly<Partial<Record<CarId, string>>>
export const MAX_COLLECTIBLE_OUTFITS = 128

export function defaultOutfit(car: CarId): string { return car + ':default' }
export const PODIUM_AVATAR_FEATURE = {
  kind: 'podium-avatar', id: 'podium-racer',
  definition: { suffix: 'podium-racer', topRank: 3, rarity: 'Legendary' },
  preview: { description: 'Worldwide Weekly Cup podium reward; cosmetic avatar.' },
} as const satisfies SeasonalFeature<'podium-avatar'>
export function podiumOutfit(car: CarId): string { return car + ':' + PODIUM_AVATAR_FEATURE.definition.suffix }
export function qualifiesForPodiumAvatar(rank: number): boolean { return rank <= PODIUM_AVATAR_FEATURE.definition.topRank }
export function isRetiredParticipationOutfit(id: unknown): boolean {
  return typeof id === 'string' && /^(blue|red|green|yellow):world-cup-racer$/.test(id)
}

export function outfitCar(id: unknown): CarId | undefined {
  if (typeof id !== 'string' || !/^[a-z]+:[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return undefined
  const car = id.split(':')[0]
  return isCarId(car) ? car : undefined
}

export function isCollectibleOutfit(id: unknown): id is string {
  const car = outfitCar(id)
  return car !== undefined && id !== defaultOutfit(car)
}

export function canEquipOutfit(car: CarId, id: unknown, owned: readonly string[]): id is string {
  return !isRetiredParticipationOutfit(id) && outfitCar(id) === car && (id === defaultOutfit(car) || (typeof id === 'string' && owned.includes(id)))
}

/** The account has one avatar. Canonical order resolves legacy multi-equipped saves only. */
export function equippedAvatar(selection: OutfitSelection | undefined, owned: readonly string[]): { car: CarId; outfitId: string } | undefined {
  for (const car of CAR_IDS) {
    const outfitId = selection?.[car]
    if (outfitId !== defaultOutfit(car) && canEquipOutfit(car, outfitId, owned)) return { car, outfitId }
  }
  return undefined
}

export function equippedOutfit(selection: OutfitSelection | undefined, car: CarId, owned: readonly string[]): string {
  const avatar = equippedAvatar(selection, owned)
  return avatar?.car === car ? avatar.outfitId : defaultOutfit(car)
}

export function availableOutfits(car: CarId, owned: readonly string[]): string[] {
  return [defaultOutfit(car), ...owned.filter(id => isCollectibleOutfit(id) && !isRetiredParticipationOutfit(id) && outfitCar(id) === car)]
}

export function defaultOutfitSelections(selection: OutfitSelection | undefined, owned: readonly string[]): Record<CarId, string> {
  const avatar = equippedAvatar(selection, owned)
  return Object.fromEntries(CAR_IDS.map(car => [car, avatar?.car === car ? avatar.outfitId : defaultOutfit(car)])) as Record<CarId, string>
}
