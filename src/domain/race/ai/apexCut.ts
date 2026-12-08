import { ROAD_GEOMETRY } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { CarId, DifficultyId, Vector2 } from '@/domain/model'
import { turnAmountAt } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/pathBuilder'

const CUT_LIMITS = { easy: { speed: 0, extra: 0 }, normal: { speed: 175, extra: 3 }, hard: { speed: 200, extra: 6 } } as const

const CUT_CAPABILITY: Record<CarId, number> = { red: 0.55, blue: 0.9, green: 1, yellow: 1 }

function sustainableBend(path: RoadPath, index: number, direction: number): number | undefined {
  const signedBend = turnAmountAt(path, index, 6) * direction
  const bend = Math.abs(signedBend)
  if (bend < 0.045 || bend > 0.19) return undefined
  const before = turnAmountAt(path, index - direction * 12, 6) * direction
  const after = turnAmountAt(path, index + direction * 12, 6) * direction
  if (before * signedBend <= 0 || after * signedBend <= 0 ||
      Math.abs(before) < 0.025 || Math.abs(after) < 0.025) return undefined
  return signedBend
}

function safeCutDestination(path: RoadPath, index: number, destination: Vector2, width: number): boolean {
  if (path.terrainSurface.materialAt(destination) === 'water') return false
  if (path.crossings.some(crossing =>
    Math.hypot(destination.x - crossing.position.x, destination.y - crossing.position.y) <
      crossing.bridgeHalfLength + width + 20
  )) return false
  const roadHeight = path.roadSurface.at(index).height
  return !(Math.abs(path.terrainSurface.heightAt(destination) - roadHeight) > 10)
}

/**
 * Returns a target-world-space displacement toward the *inside* of a bend.
 *
 * A racing shortcut may briefly leave the road, just like a human driver.
 * We never reclassify that position as paved: vehiclePhysics keeps its normal
 * off-road grip, drag, and speed penalties. The road recovery/checkpoint code
 * also remains unchanged.
 */
export function plannedApexCut(
  path: RoadPath,
  targetIndex: number,
  reversed: boolean,
  difficulty: DifficultyId,
  { car, currentRoadOffset, currentLateralVelocity, speed = 100 }: {
    car: CarId; currentRoadOffset: number; currentLateralVelocity: number; speed?: number | undefined
  },
): Vector2 {
  const none = { x: 0, y: 0 }
  if (difficulty === 'easy' || path.points.length < 8) return none
  const count = path.points.length
  if (!path.closed && (targetIndex < 4 || targetIndex >= count - 4)) return none
  const point = path.points[targetIndex]
  if (!point || point.structure !== 'surface' || point.surface !== 'street' ||
      speed > CUT_LIMITS[difficulty].speed) return none

  // The inside must be established at the prospective apex, not inferred
  // from the car's current normal, which can face another way in a hairpin.
  const direction = reversed ? -1 : 1
  const signedBend = sustainableBend(path, targetIndex, direction)
  if (signedBend === undefined) return none
  const bend = Math.abs(signedBend)
  // Favor cars built for grass/dirt rather than overriding chassis identity.
  const capability = CUT_CAPABILITY[car]
  const cornerStrength = clamp((bend - 0.04) / 0.065, 0, 1)
  const width = ROAD_GEOMETRY.onRoadRadius
  // At the apex, the target may extend only 3-6 units into the shoulder,
  // well inside the ordinary AI recovery distance.
  const maximumCut = width + CUT_LIMITS[difficulty].extra
  const offset = maximumCut * cornerStrength * capability
  if (offset < 7) return none

  // Don't command an already-wide car farther outward. Actual lateral
  // velocity, not visual chassis orientation, determines this safety guard.
  const outward = Math.max(0, Math.sign(currentRoadOffset) * currentLateralVelocity)
  const edge = Math.abs(currentRoadOffset) + outward * 0.18
  const reserve = clamp((width + 10 - edge) / 27, 0, 1)
  if (reserve < 0.05) return none

  const at = (raw: number) => path.points[
    path.closed ? ((raw % count) + count) % count : clamp(raw, 0, count - 1)
  ]
  const previous = at(targetIndex - 3)
  const next = at(targetIndex + 3)
  if (!previous || !next) return none
  const dx = next.x - previous.x
  const dy = next.y - previous.y
  const length = Math.hypot(dx, dy)
  if (length < 0.01) return none
  // Road normal is authored-forward. A positive authored turn means
  // inside lies left of its tangent, even if racing the route in reverse.
  const sign = Math.sign(signedBend) * direction
  const cut = offset * reserve * sign
  const destination = { x: point.x - dy / length * cut, y: point.y + dx / length * cut }

  // Never plan a shortcut through water, bridge supports or crossing decks.
  // Physical offroad is fine; changing support levels is not.
  if (!safeCutDestination(path, targetIndex, destination, width)) return none

  return { x: destination.x - point.x, y: destination.y - point.y }
}
