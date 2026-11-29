import type { CarId } from '@/domain/model'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
import type { PlayerPhysicsOverride } from '@/domain/race/vehiclePhysics'
import { createPlayerStatAllocation, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_STAT_MIN, PLAYER_STAT_MAX,
  type PlayerStatAllocation, type PlayerAttribute } from '@/domain/race/playerStatAllocation'

export const PLAYER_TUNING_REVISION = 'garage-v2'
const LEGACY_TUNING_REVISION = 'garage-v1'
export const PLAYER_MAX_STAT_CHANGE = 0.15
export interface PlayerTuning {
  readonly revision: typeof PLAYER_TUNING_REVISION | typeof LEGACY_TUNING_REVISION
  readonly allocation: PlayerStatAllocation
}

/** Frozen conversion for saved garage-v1 races and retries. */
const LEGACY_POINT_SCALE: Readonly<Record<PlayerAttribute, number>> = Object.freeze({
  speed: 0.005, acceleration: 0.0125, handling: 0.0075, braking: 0.0125, offroad: 0.00875,
})

export function createPlayerTuning(value: unknown): PlayerTuning {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid player tuning')
  const record = value as Record<string, unknown>
  if (record.revision !== PLAYER_TUNING_REVISION && record.revision !== LEGACY_TUNING_REVISION) throw new Error('Unknown garage tuning revision')
  return Object.freeze({ revision: record.revision, allocation: createPlayerStatAllocation(record.allocation) })
}

export function playerTuningForBuild(car: CarId, allocation?: PlayerStatAllocation): PlayerTuning | undefined {
  if (!allocation) return undefined
  const valid = createPlayerStatAllocation(allocation)
  if (PLAYER_ATTRIBUTES.every(key => valid[key] === DEFAULT_PLAYER_BUILDS[car][key])) return undefined
  return createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: valid })
}

/** Ten points target +15%, one point -15%, factory is exactly stock.
 * Ratings remain relative to each individual chassis. */
export function playerStatFactor(carId: CarId, key: PlayerAttribute, points: number): number {
  const original = DEFAULT_PLAYER_BUILDS[carId][key]
  const delta = points - original
  if (delta === 0) return 1
  const range = delta > 0 ? PLAYER_STAT_MAX - original : original - PLAYER_STAT_MIN
  return 1 + PLAYER_MAX_STAT_CHANGE * delta / range
}

type LooseSurface = 'dirt' | 'ice' | 'grass'
const looseAxes = ['max', 'accel', 'grip'] as const

/** Protect effective chassis x terrain values when upgrades stack. Ice
 * retains its separate stock tire identity. The gap preserves both cars'
 * original physics and Red's single-axis upgrade. */
function protectTruckIdentity(carId: CarId, surface: LooseSurface,
  chassis: PlayerPhysicsOverride['car'], terrain: PlayerPhysicsOverride['terrain'][LooseSurface]) {
  if (surface === 'ice' || (carId !== 'red' && carId !== 'yellow')) return terrain
  const resolved = { ...terrain }
  for (const axis of looseAxes) {
    const red = CAR_PHYSICS_SPECS.red[axis] * VEHICLE_TERRAIN_PHYSICS_SPECS.red[surface][axis]
    const yellow = CAR_PHYSICS_SPECS.yellow[axis] * VEHICLE_TERRAIN_PHYSICS_SPECS.yellow[surface][axis]
    const midpoint = (red * (1 + PLAYER_MAX_STAT_CHANGE) + yellow) / 2
    const boundary = midpoint * (carId === 'red' ? 0.99 : 1.01) / chassis[axis]
    resolved[axis] = carId === 'red' ? Math.min(terrain[axis], boundary) : Math.max(terrain[axis], boundary)
  }
  return resolved
}

export function resolvePlayerTuning(carId: CarId, tuning: PlayerTuning): PlayerPhysicsOverride {
  const { revision, allocation } = createPlayerTuning(tuning)
  const original = DEFAULT_PLAYER_BUILDS[carId]
  const factor = (key: PlayerAttribute) => revision === LEGACY_TUNING_REVISION
    ? 1 + (allocation[key] - original[key]) * LEGACY_POINT_SCALE[key]
    : playerStatFactor(carId, key, allocation[key])
  const car = CAR_PHYSICS_SPECS[carId]
  const terrain = VEHICLE_TERRAIN_PHYSICS_SPECS[carId]
  const chassis = { ...car, max: car.max * factor('speed'), accel: car.accel * factor('acceleration'),
    grip: car.grip * factor('handling'), brakingTractionScale: car.brakingTractionScale * factor('braking') }
  const loose = (surface: LooseSurface) => {
    const modified = { ...terrain[surface], max: terrain[surface].max * factor('offroad'),
      accel: terrain[surface].accel * factor('offroad'), grip: terrain[surface].grip * factor('offroad') }
    return revision === LEGACY_TUNING_REVISION ? modified : protectTruckIdentity(carId, surface, chassis, modified)
  }
  return { car: chassis, terrain: { ...terrain, dirt: loose('dirt'), ice: loose('ice'), grass: loose('grass') } }
}

export function playerTuningLabel(tuning: PlayerTuning): string {
  const a = tuning.allocation
  return `SPD ${a.speed} · ACC ${a.acceleration} · HND ${a.handling} · BRK ${a.braking} · OFF ${a.offroad}`
}
