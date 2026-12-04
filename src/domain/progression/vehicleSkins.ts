import type { SeasonalFeature } from './seasonalFeature.js'

export const VINTAGE_SKIN_ID = 'yellow:vintage'
export const VEHICLE_SKIN_FEATURES = {
  [VINTAGE_SKIN_ID]: {
    kind: 'vehicle-skin', id: VINTAGE_SKIN_ID,
    definition: { car: 'yellow', label: 'Vintage 1920' },
    preview: { description: 'Cosmetic body for Yellow; identical physics and performance.' },
  },
} as const satisfies Record<string, SeasonalFeature<'vehicle-skin'>>
export type VehicleSkinId = keyof typeof VEHICLE_SKIN_FEATURES
/** Production and preview use the same registered vehicle definitions. */
export const VEHICLE_SKINS = Object.fromEntries(Object.entries(VEHICLE_SKIN_FEATURES).map(([id, feature]) => [id, feature.definition])) as {
  readonly [K in VehicleSkinId]: typeof VEHICLE_SKIN_FEATURES[K]['definition']
}
export const STOCK_VEHICLE_ID = 'yellow:stock-vehicle'
export type VintageSkinState = 'owned' | 'equipped'
export function isVintageSkinState(value: unknown): value is VintageSkinState {
  return value === 'owned' || value === 'equipped'
}
