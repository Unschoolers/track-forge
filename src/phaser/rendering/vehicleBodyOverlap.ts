import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'

export interface VehicleOverlapBody {
  readonly vehicle: Pick<RaceVehicle, 'x' | 'y' | 'z' | 'angle'>
  readonly scale: Vector2
  readonly bounds: ReturnType<typeof vehicleBitmapBounds>
}

const BODY_HALF = 0.5
const FULL_FADE_PENETRATION = 0.65
const MAX_SHARED_SURFACE_HEIGHT_GAP = 6
const SMOOTHSTEP_COEFFICIENTS = { quadratic: 3, cubicMagnitude: 2 }

function horizontalReach({ bounds, scale }: VehicleOverlapBody): number {
  // A conservative bound along either world axis, including the art's offset.
  return Math.max(Math.abs(bounds.x), Math.abs(bounds.x + bounds.width)) * scale.x + bounds.height * scale.y * BODY_HALF
}

function projectedSeparation(a: VehicleOverlapBody, b: VehicleOverlapBody, dx: number, dy: number): number {
  const aCos = Math.cos(a.vehicle.angle)
  const aSin = Math.sin(a.vehicle.angle)
  const bCos = Math.cos(b.vehicle.angle)
  const bSin = Math.sin(b.vehicle.angle)
  const parallel = Math.abs(aCos * bCos + aSin * bSin)
  const perpendicular = Math.abs(aCos * bSin - aSin * bCos)
  const aLength = a.bounds.width * a.scale.x * BODY_HALF
  const aWidth = a.bounds.height * a.scale.y * BODY_HALF
  const bLength = b.bounds.width * b.scale.x * BODY_HALF
  const bWidth = b.bounds.height * b.scale.y * BODY_HALF
  const aOffset = a.bounds.x * a.scale.x + aLength
  const bOffset = b.bounds.x * b.scale.x + bLength
  const centerDx = dx + bOffset * bCos - aOffset * aCos
  const centerDy = dy + bOffset * bSin - aOffset * aSin
  // Project both rectangles along and across each car to distinguish separated
  // silhouettes at different headings, even when their screen bounds overlap.
  return Math.max(
    Math.abs(centerDx * aCos + centerDy * aSin) / (aLength + bLength * parallel + bWidth * perpendicular),
    Math.abs(centerDy * aCos - centerDx * aSin) / (aWidth + bLength * perpendicular + bWidth * parallel),
    Math.abs(centerDx * bCos + centerDy * bSin) / (bLength + aLength * parallel + aWidth * perpendicular),
    Math.abs(centerDy * bCos - centerDx * bSin) / (bWidth + aLength * perpendicular + aWidth * parallel),
  )
}

/** Visual overlap only, for grounded bodies already on the same render layer. */
export function vehicleBodyOverlap(a: VehicleOverlapBody, b: VehicleOverlapBody): number {
  const height = Math.abs(a.vehicle.z - b.vehicle.z) / MAX_SHARED_SURFACE_HEIGHT_GAP
  if (height >= 1) return 0
  const dx = b.vehicle.x - a.vehicle.x
  const dy = b.vehicle.y - a.vehicle.y
  if (Math.max(Math.abs(dx), Math.abs(dy)) >= horizontalReach(a) + horizontalReach(b)) return 0
  const penetration = (1 - projectedSeparation(a, b, dx, dy)) / FULL_FADE_PENETRATION
  const strength = clamp(Math.min(penetration, 1 - height), 0, 1)
  return strength * strength * (SMOOTHSTEP_COEFFICIENTS.quadratic - SMOOTHSTEP_COEFFICIENTS.cubicMagnitude * strength)
}
