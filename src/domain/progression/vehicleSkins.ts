import type { CarId } from '../carId.js'
import type { SeasonalFeature } from './seasonalFeature.js'

import { isStudioSkinId, parseStudioSkinId, type StudioSkinId, type BundledVehicleSkinId, MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, VINTAGE_SKIN_ID, type VehiclePreviewSkinId, type VehicleSkinId } from './vehicleSkinId.js'
export { isStudioSkinId, parseStudioSkinId, studioSkinId, type StudioSkinId, type BundledVehicleSkinId, MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, VINTAGE_SKIN_ID, type VehicleSkinId, type VehiclePreviewSkinId } from './vehicleSkinId.js'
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
  [SLEIGH_SKIN_ID]: {
    kind: 'vehicle-skin', gifting: 'not-giftable', id: SLEIGH_SKIN_ID,
    definition: { car: 'green', label: "Santa's Sleigh" },
    preview: { description: 'Winter Legends pass reward for Green. Fixed colors, unchanged handling.' },
  },
} as const satisfies Record<VehiclePreviewSkinId, SeasonalFeature<'vehicle-skin'>>
/** Only registered, grantable skins enter persistence, ghosts and Cup reward validation. */
export const VEHICLE_SKINS = {
  [VINTAGE_SKIN_ID]: VEHICLE_SKIN_FEATURES[VINTAGE_SKIN_ID].definition,
  [MONSTER_TRUCK_SKIN_ID]: VEHICLE_SKIN_FEATURES[MONSTER_TRUCK_SKIN_ID].definition,
  [SLEIGH_SKIN_ID]: VEHICLE_SKIN_FEATURES[SLEIGH_SKIN_ID].definition,
} as const satisfies Record<BundledVehicleSkinId, { car: CarId; label: string }>
export const BUNDLED_SKIN_IDS = Object.keys(VEHICLE_SKINS) as BundledVehicleSkinId[]
export type GiftableSkinId = { [K in BundledVehicleSkinId]: typeof VEHICLE_SKIN_FEATURES[K]['gifting'] extends 'not-giftable' ? never : K }[BundledVehicleSkinId]

export function isGiftableVehicleSkin(value: unknown): value is GiftableSkinId {
  return BUNDLED_SKIN_IDS.some(id => id === value && VEHICLE_SKIN_FEATURES[id].gifting !== 'not-giftable')
}

export function isCupSkin(id: VehicleSkinId): boolean {
  return (parseStudioSkinId(id)?.id ?? id) !== SLEIGH_SKIN_ID
}

export const STOCK_VEHICLE_ID = 'yellow:stock-vehicle'
export const STOCK_GREEN_VEHICLE_ID = 'green:stock-vehicle'
export type VehicleSkinState = 'owned' | 'equipped'
export type VintageSkinState = VehicleSkinState
export function isVintageSkinState(value: unknown): value is VehicleSkinState {
  return value === 'owned' || value === 'equipped'
}

/** Keep the existing Vintage wire field; new ownership is additive. */
export interface VehicleSkinOwnership {
  readonly studioSkins?: Partial<Record<StudioSkinId, VehicleSkinState>> | undefined
  readonly vintageSkin?: VehicleSkinState | undefined
  readonly monsterTruckSkin?: VehicleSkinState | undefined
  readonly sleighSkin?: VehicleSkinState | undefined
}

export const VEHICLE_SKIN_SLOTS = {
  [VINTAGE_SKIN_ID]: { field: 'vintageSkin', stockId: STOCK_VEHICLE_ID },
  [MONSTER_TRUCK_SKIN_ID]: { field: 'monsterTruckSkin', stockId: STOCK_GREEN_VEHICLE_ID },
  [SLEIGH_SKIN_ID]: { field: 'sleighSkin', stockId: STOCK_GREEN_VEHICLE_ID },
} as const satisfies Record<BundledVehicleSkinId, { field: keyof VehicleSkinOwnership; stockId: string }>

export function equippedVehicleSkin(ownership: VehicleSkinOwnership | undefined, car: CarId): VehicleSkinId | undefined {
  for (const [id, state] of Object.entries(ownership?.studioSkins ?? {})) {
    if (state === 'equipped' && isStudioSkinId(id) && parseStudioSkinId(id)?.car === car) return id
  }
  return BUNDLED_SKIN_IDS.find(id =>
    VEHICLE_SKINS[id].car === car && ownership?.[VEHICLE_SKIN_SLOTS[id].field] === 'equipped')
}

export function vehicleSkinSelection(id: unknown): BundledVehicleSkinId | undefined {
  return BUNDLED_SKIN_IDS.find(skin => id === skin || id === VEHICLE_SKIN_SLOTS[skin].stockId)
}

export function matchesVehicleSkin(value: unknown, car: unknown): value is VehicleSkinId {
  if (typeof value !== 'string' || !car) return false
  if (Object.hasOwn(VEHICLE_SKINS, value)) return VEHICLE_SKINS[value as BundledVehicleSkinId].car === car
  return parseStudioSkinId(value)?.car === car
}

const studioFeatures = new Map<StudioSkinId, SeasonalFeature<'vehicle-skin'>>()

export function registeredStudioSkins() { return [...studioFeatures.values()] }

export function registerStudioSkin(id: StudioSkinId, label: string) {
  const ref = parseStudioSkinId(id)
  if (!ref) throw new Error('Invalid skin registration')
  studioFeatures.set(id, {
    kind: 'vehicle-skin', id, gifting: 'not-giftable', definition: { car: ref.car, label },
    preview: { description: `Cosmetic body for ${ref.car}. Base car performance is unchanged.` },
  })
}

export function vehicleSkinDefinition(id: VehicleSkinId): { car: CarId; label: string } {
  if (!isStudioSkinId(id)) return VEHICLE_SKINS[id]
  const ref = parseStudioSkinId(id)
  if (!ref) throw new Error('Invalid skin reference')
  return studioFeatures.get(id)?.definition ?? { car: ref.car, label: ref.id.slice(ref.car.length + 1).replace(/[-:]/g, ' ') }
}
