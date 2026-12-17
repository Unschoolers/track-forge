export const VINTAGE_SKIN_ID = 'yellow:vintage'
export const MONSTER_TRUCK_SKIN_ID = 'green:monster-truck'
export type VehicleSkinId = typeof VINTAGE_SKIN_ID
/** Preview-only artwork is intentionally excluded from persisted reward IDs. */
export type VehiclePreviewSkinId = VehicleSkinId | typeof MONSTER_TRUCK_SKIN_ID
