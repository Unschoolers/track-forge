import type { CarId } from '@/domain/model'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
import type { PlayerPhysicsOverride } from '@/domain/race/vehiclePhysics'
import { createPlayerStatAllocation, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES,
  type PlayerStatAllocation, type PlayerAttribute } from '@/domain/race/playerStatAllocation'

export const PLAYER_TUNING_REVISION = 'garage-v1'
export interface PlayerTuning {
  readonly revision: typeof PLAYER_TUNING_REVISION
  readonly allocation: PlayerStatAllocation
}

/** Conservative first playable envelope, not a claim of equal lap-time value.
 * The pilot study finds speed most influential, acceleration/brakes weakest,
 * and handling/loose-surface gains intermediate. Keep all axes within the
 * measured +/-10% parameter neighborhood even at an extreme allocation.
 */
export const PLAYER_POINT_SCALE: Readonly<Record<PlayerAttribute, number>> = Object.freeze({
  speed: 0.005, acceleration: 0.0125, handling: 0.0075, braking: 0.0125, offroad: 0.00875,
})

export function createPlayerTuning(value: unknown): PlayerTuning {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid player tuning')
  const record = value as Record<string, unknown>
  if (record.revision !== PLAYER_TUNING_REVISION) throw new Error('Unknown garage tuning revision')
  return Object.freeze({ revision: PLAYER_TUNING_REVISION, allocation: createPlayerStatAllocation(record.allocation) })
}

export function playerTuningForBuild(car: CarId, allocation?: PlayerStatAllocation): PlayerTuning | undefined {
  if (!allocation) return undefined
  const valid = createPlayerStatAllocation(allocation)
  if (PLAYER_ATTRIBUTES.every(key => valid[key] === DEFAULT_PLAYER_BUILDS[car][key])) return undefined
  return createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: valid })
}

export function resolvePlayerTuning(carId: CarId, tuning: PlayerTuning): PlayerPhysicsOverride {
  const { allocation } = createPlayerTuning(tuning)
  const original = DEFAULT_PLAYER_BUILDS[carId]
  const factor = (key: PlayerAttribute) => 1 + (allocation[key] - original[key]) * PLAYER_POINT_SCALE[key]
  const car = CAR_PHYSICS_SPECS[carId]
  const terrain = VEHICLE_TERRAIN_PHYSICS_SPECS[carId]
  const loose = (surface: 'dirt' | 'ice' | 'grass') => ({
    ...terrain[surface], max: terrain[surface].max * factor('offroad'),
    accel: terrain[surface].accel * factor('offroad'), grip: terrain[surface].grip * factor('offroad'),
  })
  return {
    car: { ...car, max: car.max * factor('speed'), accel: car.accel * factor('acceleration'),
      grip: car.grip * factor('handling'), brakingTractionScale: car.brakingTractionScale * factor('braking') },
    terrain: { ...terrain, dirt: loose('dirt'), ice: loose('ice'), grass: loose('grass') },
  }
}
