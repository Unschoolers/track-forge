export const VINTAGE_SKIN_ID = 'yellow:vintage'
export const STOCK_VEHICLE_ID = 'yellow:stock-vehicle'
export type VintageSkinState = 'owned' | 'equipped'
export function isVintageSkinState(value: unknown): value is VintageSkinState {
  return value === 'owned' || value === 'equipped'
}
