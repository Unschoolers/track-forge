import type { CarId } from '../carId.js'
import { parseStudioSkinId } from './vehicleSkinId.js'
import { BUNDLED_SKIN_IDS, isVintageSkinState, VEHICLE_SKINS, VEHICLE_SKIN_SLOTS, type VehicleSkinOwnership, type VehicleSkinState } from './vehicleSkins.js'

export type StudioSkinOwnership = NonNullable<VehicleSkinOwnership['studioSkins']>
type BundledField = typeof VEHICLE_SKIN_SLOTS[keyof typeof VEHICLE_SKIN_SLOTS]['field']
type Ownership = Partial<Record<BundledField, VehicleSkinState>> & { studioSkins?: StudioSkinOwnership }

function validStudioSkins(value: unknown, equipped: Set<CarId>): value is StudioSkinOwnership {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  for (const [id, state] of Object.entries(value)) {
    const skin = parseStudioSkinId(id)
    if (!skin || !isVintageSkinState(state)) return false
    if (state === 'equipped') {
      if (equipped.has(skin.car)) return false
      equipped.add(skin.car)
    }
  }
  return true
}

/** One equipped body per car across both bundled and Studio skins, on disk and on the wire. */
export function decodeSkinOwnership(value: Partial<Record<keyof VehicleSkinOwnership, unknown>>): Ownership | undefined {
  const equipped = new Set<CarId>()
  const result: Ownership = {}
  for (const id of BUNDLED_SKIN_IDS) {
    const { field } = VEHICLE_SKIN_SLOTS[id]
    const state = value[field]
    if (state === undefined) continue
    if (!isVintageSkinState(state)) return undefined
    const { car } = VEHICLE_SKINS[id]
    if (state === 'equipped') {
      if (equipped.has(car)) return undefined
      equipped.add(car)
    }
    result[field] = state
  }
  if (value.studioSkins === undefined) return result
  return validStudioSkins(value.studioSkins, equipped) ? { ...result, studioSkins: value.studioSkins } : undefined
}
