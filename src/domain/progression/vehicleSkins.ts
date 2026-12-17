import type { SeasonalFeature } from './seasonalFeature.js'

import { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID, type VehiclePreviewSkinId } from './vehicleSkinId.js'
export { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID, type VehicleSkinId, type VehiclePreviewSkinId } from './vehicleSkinId.js'
export const VEHICLE_SKIN_FEATURES = {
  [VINTAGE_SKIN_ID]: {
    kind: 'vehicle-skin', id: VINTAGE_SKIN_ID,
    definition: { car: 'yellow', label: 'Vintage 1920' },
    preview: { description: 'Cosmetic body for Yellow; identical physics and performance.' },
  },
  [MONSTER_TRUCK_SKIN_ID]: {
    kind: 'vehicle-skin', id: MONSTER_TRUCK_SKIN_ID,
    definition: { car: 'green', label: 'Monster Truck 1980' },
    preview: { description: 'Legendary body preview for Green; identical physics and performance.' },
  },
} as const satisfies Record<VehiclePreviewSkinId, SeasonalFeature<'vehicle-skin'>>
/** Only released, grantable skins enter persistence, ghosts and Cup reward validation. */
export const VEHICLE_SKINS = {
  [VINTAGE_SKIN_ID]: VEHICLE_SKIN_FEATURES[VINTAGE_SKIN_ID].definition,
} as const
export const STOCK_VEHICLE_ID = 'yellow:stock-vehicle'
export type VintageSkinState = 'owned' | 'equipped'
export function isVintageSkinState(value: unknown): value is VintageSkinState {
  return value === 'owned' || value === 'equipped'
}
