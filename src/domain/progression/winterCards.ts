import { CAR_IDS, type CarId } from '../carId.js'
import { seasonalAvatarReveal } from './rewardReveal.js'
import { WINTER_EDITION, type WinterRarity } from './profileAvatarIdentity.js'

/** Independent of Cup standings. One owned ID unlocks both artwork and portrait. */
export function winterCardOutfit(car: CarId, rarity: WinterRarity): string {
  return `${car}:${WINTER_EDITION}-${rarity.toLowerCase()}`
}

export const WINTER_DRIVER_LABEL = { blue: 'Blue', red: 'Red', green: 'Green', yellow: 'Yellow' } as const
const winterCards = CAR_IDS.flatMap(car => (['Common', 'Legendary'] as const).map(rarity => ({
  car, rarity, outfitId: winterCardOutfit(car, rarity), label: `Winter Legends · ${WINTER_DRIVER_LABEL[car]}`,
})))

export function winterCard(outfitId: string | undefined) {
  return winterCards.find(card => card.outfitId === outfitId)
}

export function winterCardReveal(car: CarId, rarity: WinterRarity, preview: boolean) {
  const card = winterCard(winterCardOutfit(car, rarity))
  if (!card) throw new Error('Unknown Winter Legends card')
  return seasonalAvatarReveal(card, true, preview)
}
