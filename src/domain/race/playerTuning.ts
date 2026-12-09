import type { CarId } from '@/domain/model'
import { CAR_PHYSICS_SPECS, SURFACE_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS, type PlayerPhysicsOverride } from '@/domain/race/vehiclePhysicsConfig'
import { createPlayerStatAllocation, DEFAULT_PLAYER_BUILDS, LEGACY_PLAYER_BUILDS, PLAYER_FACTORY_POINTS, LEGACY_PLAYER_STAT_BUDGET, PLAYER_STAT_BUDGET, PLAYER_ATTRIBUTES, PLAYER_STAT_MIN, PLAYER_STAT_MAX,
  type PlayerStatAllocation, type PlayerAttribute } from '@/domain/race/playerStatAllocation'

const FIXED_TUNING_REVISION = 'garage-v5'
// Issuance is independent from supported historical snapshot mappings.
export const PLAYER_TUNING_REVISION = FIXED_TUNING_REVISION
const BRAKE_CONTROL_REVISION = 'garage-v4'
const NEUTRAL_TUNING_REVISION = 'garage-v3'
/** Fixed brake-control increment; provisional until the player lab is reviewed. */
export const BRAKE_STABILITY_PER_POINT = 0.12
const PREVIOUS_TUNING_REVISION = 'garage-v2'
const LEGACY_TUNING_REVISION = 'garage-v1'
export const PLAYER_MAX_STAT_CHANGE = 0.15
export interface PlayerTuning {
  readonly revision: typeof FIXED_TUNING_REVISION | typeof BRAKE_CONTROL_REVISION | typeof NEUTRAL_TUNING_REVISION | typeof LEGACY_TUNING_REVISION | typeof PREVIOUS_TUNING_REVISION
  readonly allocation: PlayerStatAllocation
}

/** Frozen conversion for saved garage-v1 races and retries. */
const LEGACY_POINT_SCALE: Readonly<Record<PlayerAttribute, number>> = Object.freeze({
  speed: 0.005, acceleration: 0.0125, handling: 0.0075, braking: 0.0125, offroad: 0.00875,
})

export function createPlayerTuning(value: unknown): PlayerTuning {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid player tuning')
  const record = value as Record<string, unknown>
  if (record.revision !== FIXED_TUNING_REVISION && record.revision !== BRAKE_CONTROL_REVISION && record.revision !== NEUTRAL_TUNING_REVISION && record.revision !== LEGACY_TUNING_REVISION && record.revision !== PREVIOUS_TUNING_REVISION) throw new Error('Unknown garage tuning revision')
  const neutralBudget = record.revision === FIXED_TUNING_REVISION || record.revision === BRAKE_CONTROL_REVISION || record.revision === NEUTRAL_TUNING_REVISION
  const budget = neutralBudget ? PLAYER_STAT_BUDGET : LEGACY_PLAYER_STAT_BUDGET
  const allocation = createPlayerStatAllocation(record.allocation, budget)
  if (!neutralBudget &&
      PLAYER_ATTRIBUTES.reduce((sum, key) => sum + allocation[key], 0) !== LEGACY_PLAYER_STAT_BUDGET) {
    throw new RangeError('Legacy tuning requires a complete allocation')
  }
  return Object.freeze({ revision: record.revision, allocation })
}

export function playerTuningForBuild(car: CarId, allocation?: PlayerStatAllocation): PlayerTuning | undefined {
  if (!allocation) return undefined
  const valid = createPlayerStatAllocation(allocation)
  if (PLAYER_ATTRIBUTES.every(key => valid[key] === DEFAULT_PLAYER_BUILDS[car][key])) return undefined
  return createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: valid })
}

/** Historical garage-v3/v4 percentage mapping; never used for new builds. */
export function playerStatFactor(_carId: CarId, _key: PlayerAttribute, points: number): number {
  return anchoredStatFactor(PLAYER_FACTORY_POINTS, points)
}

function anchoredStatFactor(original: number, points: number): number {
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
  if (revision === FIXED_TUNING_REVISION) return resolveFixedTuning(carId, allocation)
  const original = LEGACY_PLAYER_BUILDS[carId]
  const factor = (key: PlayerAttribute) => revision === LEGACY_TUNING_REVISION
    ? 1 + (allocation[key] - original[key]) * LEGACY_POINT_SCALE[key]
    : revision === PREVIOUS_TUNING_REVISION
      ? anchoredStatFactor(original[key], allocation[key])
      : playerStatFactor(carId, key, allocation[key])
  const car = CAR_PHYSICS_SPECS[carId]
  const terrain = VEHICLE_TERRAIN_PHYSICS_SPECS[carId]
  const chassis = { ...car, max: car.max * factor('speed'), accel: car.accel * factor('acceleration'),
    grip: car.grip * factor('handling'), brakingTractionScale: car.brakingTractionScale * factor('braking'),
    ...(revision === BRAKE_CONTROL_REVISION ? brakeStability(allocation) : {}) }
  const loose = (surface: LooseSurface) => {
    const modified = { ...terrain[surface], max: terrain[surface].max * factor('offroad'),
      accel: terrain[surface].accel * factor('offroad'), grip: terrain[surface].grip * factor('offroad') }
    return revision === LEGACY_TUNING_REVISION ? modified : protectTruckIdentity(carId, surface, chassis, modified)
  }
  return { car: chassis, terrain: { ...terrain, dirt: loose('dirt'), ice: loose('ice'), grass: loose('grass') } }
}

/** Fixed increments are absolute effective parameter units, not percentages.
 * Loose-surface steps are independently bounded to preserve terrain specialties
 * without a car-dependent cap or multiplication of garage bonuses. */
const STREET_STEPS = { max: 9, accel: 6.5, grip: 0.05, braking: 0.08 } as const
const LOOSE_STEPS = {
  dirt: { general: { max: 0, accel: 3, grip: 0.035 }, offroad: { max: 5, accel: 3, grip: 0.03 } },
  grass: { general: { max: 0, accel: 2, grip: 0.035 }, offroad: { max: 5, accel: 3, grip: 0.03 } },
  ice: { general: { max: 0, accel: 4, grip: 0.02 }, offroad: { max: 5, accel: 4, grip: 0.02 } },
} as const
const AXIS_ATTRIBUTE = { max: 'speed', accel: 'acceleration', grip: 'handling' } as const

function pointDelta(points: number): number { return points - PLAYER_FACTORY_POINTS }

function brakeStability(allocation: PlayerStatAllocation): { brakeStabilityScale?: number } {
  const delta = pointDelta(allocation.braking)
  return delta === 0 ? {} : { brakeStabilityScale: 1 + delta * BRAKE_STABILITY_PER_POINT }
}

function resolveFixedTuning(carId: CarId, allocation: PlayerStatAllocation): PlayerPhysicsOverride {
  const car = CAR_PHYSICS_SPECS[carId]
  const terrain = VEHICLE_TERRAIN_PHYSICS_SPECS[carId]
  const chassis = { ...car,
    max: car.max + pointDelta(allocation.speed) * STREET_STEPS.max,
    ...(allocation.speed === PLAYER_FACTORY_POINTS ? {} : { looseSafetySpeed: car.max }),
    accel: car.accel + pointDelta(allocation.acceleration) * STREET_STEPS.accel,
    grip: car.grip + pointDelta(allocation.handling) * STREET_STEPS.grip,
    brakingTractionScale: car.brakingTractionScale + pointDelta(allocation.braking) * STREET_STEPS.braking,
    ...brakeStability(allocation),
  }
  const loose = (surface: LooseSurface) => {
    const factory = terrain[surface]
    const resolved = { ...factory }
    const steps = LOOSE_STEPS[surface]
    for (const axis of looseAxes) {
      const general = pointDelta(allocation[AXIS_ATTRIBUTE[axis]])
      const offroad = pointDelta(allocation.offroad)
      if (general === 0 && offroad === 0) continue
      const ground = SURFACE_PHYSICS_SPECS[surface][axis]
      const effective = car[axis] * ground * factory[axis] +
        general * steps.general[axis] + offroad * steps.offroad[axis]
      // The integrator still multiplies chassis, surface and terrain. Solve
      // for the terrain modifier so the garage contribution is additive.
      resolved[axis] = effective / (chassis[axis] * ground)
    }
    return resolved
  }
  return { car: chassis, terrain: { ...terrain, dirt: loose('dirt'), ice: loose('ice'), grass: loose('grass') } }
}

export function playerTuningLabel(tuning: PlayerTuning): string {
  const a = tuning.allocation
  return `SPD ${a.speed} · ACC ${a.acceleration} · HND ${a.handling} · BRK ${a.braking} · OFF ${a.offroad}`
}

/** Actual configured parameters (not measured lap, acceleration or stopping times).
 * Off-road is the mean effective maximum speed on dirt, grass and ice. */
export function playerPerformanceValues(carId: CarId, allocation: PlayerStatAllocation): Readonly<Record<PlayerAttribute, number>> {
  const { car, terrain } = resolvePlayerTuning(carId, { revision: PLAYER_TUNING_REVISION, allocation })
  const offroad = (['dirt', 'grass', 'ice'] as const).reduce((sum, surface) =>
    sum + car.max * SURFACE_PHYSICS_SPECS[surface].max * terrain[surface].max, 0) / 3
  return { speed: car.max, acceleration: car.accel, handling: car.grip,
    braking: car.brakingTractionScale, offroad }
}
