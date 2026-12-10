import type { CarId } from '../carId.js'
import { isPaintColor, type PaintChoice, type PaintColor } from '../progression/carPaint.js'
import { VEHICLE_SKINS, type VehicleSkinId } from '../progression/vehicleSkins.js'

/** Captured once per run. Cosmetic metadata never affects timing or race identity. */
export interface GhostAppearance {
  readonly paint: PaintChoice
  readonly skin?: VehicleSkinId
  readonly neonColor?: PaintColor
}

export function decodeGhostAppearance(value: unknown, car: CarId): GhostAppearance | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { paint, skin, neonColor } = value as Record<string, unknown>
  if (paint !== 'factory' && !isPaintColor(paint)) return undefined
  if (skin !== undefined && (typeof skin !== 'string' || !Object.hasOwn(VEHICLE_SKINS, skin) ||
    VEHICLE_SKINS[skin as VehicleSkinId].car !== car)) return undefined
  if (neonColor !== undefined && !isPaintColor(neonColor)) return undefined
  return { paint, ...(skin !== undefined ? { skin: skin as VehicleSkinId } : {}),
    ...(neonColor !== undefined ? { neonColor } : {}) }
}
