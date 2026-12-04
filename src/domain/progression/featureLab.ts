import { CAR_IDS } from '../carId.js'
import { RACER_CARD_RARITIES, racerCardOutfit, type RacerCardRarity } from './racerCards.js'
import { VEHICLE_SKINS, VINTAGE_SKIN_ID, type VehicleSkinId } from './vehicleSkins.js'
import { WEEKLY_EVENTS } from '../race/weeklyEvents.js'

/** Synthetic ranks are presentation inputs, never a persisted RacerCardAward. */
export const FEATURE_LAB_CARD_RANKS = {
  Common: 26, Rare: 6, 'Super Rare': 4, Legendary: 1,
} as const satisfies Record<RacerCardRarity, number>
export const FEATURE_LAB_CARD_ENTRANTS = 100

/** Every seasonal skin must explicitly describe its practice adapter. */
export const FEATURE_LAB_SKINS = {
  [VINTAGE_SKIN_ID]: { practice: 'vintage', description: 'Cosmetic body for Yellow; identical physics and performance.' },
} as const satisfies Record<VehicleSkinId, { practice: string; description: string }>

export function featureLabCatalog() {
  return {
    cards: CAR_IDS.flatMap(car => RACER_CARD_RARITIES.map(rarity => ({
      id: racerCardOutfit(car, rarity), car, rarity, rank: FEATURE_LAB_CARD_RANKS[rarity], entrants: FEATURE_LAB_CARD_ENTRANTS,
    }))),
    skins: (Object.keys(FEATURE_LAB_SKINS) as VehicleSkinId[]).map(id => ({ id: id as VehicleSkinId, ...VEHICLE_SKINS[id], ...FEATURE_LAB_SKINS[id] })),
    weeklyEvents: WEEKLY_EVENTS,
  }
}

export function isFeatureLabSkin(value: unknown): value is VehicleSkinId {
  return typeof value === 'string' && Object.hasOwn(FEATURE_LAB_SKINS, value)
}
