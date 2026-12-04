export const VINTAGE_SKIN_ID = 'yellow:vintage'
export const VEHICLE_SKINS = {
  [VINTAGE_SKIN_ID]: { car: 'yellow', label: 'Vintage 1920' },
} as const
export type VehicleSkinId = keyof typeof VEHICLE_SKINS
export const STOCK_VEHICLE_ID = 'yellow:stock-vehicle'
export type VintageSkinState = 'owned' | 'equipped'
export function isVintageSkinState(value: unknown): value is VintageSkinState {
  return value === 'owned' || value === 'equipped'
}
