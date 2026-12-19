import type { CarId } from '../carId.js'
import { parseStudioSkinId } from './vehicleSkinId.js'
import { isVintageSkinState, equippedVehicleSkin, type VehicleSkinOwnership } from './vehicleSkins.js'

export type StudioSkinOwnership = NonNullable<VehicleSkinOwnership['studioSkins']>

/** The same invariants apply to cloud snapshots and stored owner documents. */
export function validStudioSkins(value: unknown, bundled: VehicleSkinOwnership): value is StudioSkinOwnership {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const equipped = new Set<CarId>()
  const legacy = { vintageSkin: bundled.vintageSkin, monsterTruckSkin: bundled.monsterTruckSkin }
  for (const [id, state] of Object.entries(value)) {
    const skin = parseStudioSkinId(id)
    if (!skin || !isVintageSkinState(state)) return false
    if (state === 'equipped') {
      if (equipped.has(skin.car) || equippedVehicleSkin(legacy, skin.car)) return false
      equipped.add(skin.car)
    }
  }
  return true
}
