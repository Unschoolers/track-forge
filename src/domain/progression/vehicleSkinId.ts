export const VINTAGE_SKIN_ID = 'yellow:vintage'
export const MONSTER_TRUCK_SKIN_ID = 'green:monster-truck'
export type VehicleSkinId = typeof VINTAGE_SKIN_ID | typeof MONSTER_TRUCK_SKIN_ID
/** Preview and production use the same registered artwork. */
export type VehiclePreviewSkinId = VehicleSkinId
