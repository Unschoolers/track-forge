import type { CarId } from '../carId.js'
import type { SeasonalFeature } from './seasonalFeature.js'

import { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID, type VehiclePreviewSkinId, type VehicleSkinId } from './vehicleSkinId.js'
export { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID, type VehicleSkinId, type VehiclePreviewSkinId } from './vehicleSkinId.js'
export const VEHICLE_SKIN_FEATURES = {
  [VINTAGE_SKIN_ID]: {
    kind: 'vehicle-skin', gifting: 'after-release', id: VINTAGE_SKIN_ID,
    definition: { car: 'yellow', label: 'Vintage 1920' },
    preview: { description: 'Cosmetic body for Yellow; identical physics and performance.' },
  },
  [MONSTER_TRUCK_SKIN_ID]: {
    kind: 'vehicle-skin', gifting: 'after-release', id: MONSTER_TRUCK_SKIN_ID,
    definition: { car: 'green', label: 'Monster Truck 1980' },
    preview: { description: 'Legendary body for Green; identical physics and performance.' },
  },
} as const satisfies Record<VehiclePreviewSkinId, SeasonalFeature<'vehicle-skin'>>
/** Only registered, grantable skins enter persistence, ghosts and Cup reward validation. */
export const VEHICLE_SKINS = {
  [VINTAGE_SKIN_ID]: VEHICLE_SKIN_FEATURES[VINTAGE_SKIN_ID].definition,
  [MONSTER_TRUCK_SKIN_ID]: VEHICLE_SKIN_FEATURES[MONSTER_TRUCK_SKIN_ID].definition,
} as const satisfies Record<VehicleSkinId, { car: CarId; label: string }>
export const STOCK_VEHICLE_ID = 'yellow:stock-vehicle'
export const STOCK_GREEN_VEHICLE_ID = 'green:stock-vehicle'
export type VehicleSkinState = 'owned' | 'equipped'
export type VintageSkinState = VehicleSkinState
export function isVintageSkinState(value: unknown): value is VehicleSkinState {
  return value === 'owned' || value === 'equipped'
}

/** Keep the existing Vintage wire field; new ownership is additive. */
export interface VehicleSkinOwnership {
  readonly vintageSkin?: VehicleSkinState | undefined
  readonly monsterTruckSkin?: VehicleSkinState | undefined
}

export const VEHICLE_SKIN_SLOTS = {
  [VINTAGE_SKIN_ID]: { field: 'vintageSkin', stockId: STOCK_VEHICLE_ID },
  [MONSTER_TRUCK_SKIN_ID]: { field: 'monsterTruckSkin', stockId: STOCK_GREEN_VEHICLE_ID },
} as const satisfies Record<VehicleSkinId, { field: keyof VehicleSkinOwnership; stockId: string }>

export function equippedVehicleSkin(ownership: VehicleSkinOwnership | undefined, car: CarId): VehicleSkinId | undefined {
  return (Object.keys(VEHICLE_SKINS) as VehicleSkinId[]).find(id =>
    VEHICLE_SKINS[id].car === car && ownership?.[VEHICLE_SKIN_SLOTS[id].field] === 'equipped')
}

export function vehicleSkinSelection(id: unknown): VehicleSkinId | undefined {
  return (Object.keys(VEHICLE_SKIN_SLOTS) as VehicleSkinId[]).find(skin => id === skin || id === VEHICLE_SKIN_SLOTS[skin].stockId)
}
