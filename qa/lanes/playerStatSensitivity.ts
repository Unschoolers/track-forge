import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
import type { PlayerPhysicsOverride } from '@/domain/race/vehiclePhysics'
import { runPlayerBalanceProbe, type ProbeSurface } from './balancePlayerProbes'

export const ATTRIBUTES = ['speed', 'acceleration', 'handling', 'braking', 'offroad'] as const
export type Attribute = typeof ATTRIBUTES[number]
export const DELTAS = [-0.1, -0.05, 0.05, 0.1] as const
const SURFACES = ['street', 'dirt', 'ice', 'grass'] as const satisfies readonly ProbeSurface[]

/** Experimental, symmetric parameter perturbations, NOT final point conversions. */
export function perturbPlayerPhysics(carId: CarId, attribute: Attribute, delta: number): PlayerPhysicsOverride {
  if (!Number.isFinite(delta) || Math.abs(delta) > 0.1) throw new RangeError('Probe delta must be within ±10%')
  const car = CAR_PHYSICS_SPECS[carId]
  const terrain = VEHICLE_TERRAIN_PHYSICS_SPECS[carId]
  const factor = 1 + delta
  const scaleTerrain = (surface: Exclude<ProbeSurface, 'street'>) => ({
    ...terrain[surface],
    max: terrain[surface].max * factor,
    accel: terrain[surface].accel * factor,
    grip: terrain[surface].grip * factor,
  })
  switch (attribute) {
    case 'speed': return { car: { ...car, max: car.max * factor }, terrain }
    case 'acceleration': return { car: { ...car, accel: car.accel * factor }, terrain }
    case 'handling': return { car: { ...car, grip: car.grip * factor }, terrain }
    // Raw brake force is often already traction-limited. Scale the actual
    // service-brake response after that limit, leaving corner grip unchanged.
    case 'braking': return { car: { ...car, brakingTractionScale: car.brakingTractionScale * factor }, terrain }
    case 'offroad': return { car, terrain: { ...terrain, dirt: scaleTerrain('dirt'), ice: scaleTerrain('ice'), grass: scaleTerrain('grass') } }
  }
}

export function runPlayerSensitivityMatrix() {
  const baselines = SURFACES.flatMap(surface => CAR_IDS.map(car => runPlayerBalanceProbe(car, surface)))
  const samples = baselines.flatMap(baseline => ATTRIBUTES.flatMap(attribute => DELTAS.map(delta => {
    const probe = runPlayerBalanceProbe(baseline.car, baseline.surface, perturbPlayerPhysics(baseline.car, attribute, delta))
    const percent = (value: number, reference: number) => reference > 0 ? 100 * (value / reference - 1) : null
    return {
      attribute, delta, probe,
      changePercent: {
        speedAt20s: percent(probe.acceleration.speedAt20s, baseline.acceleration.speedAt20s),
        distanceAt1_5s: percent(probe.acceleration.distanceAt1_5s, baseline.acceleration.distanceAt1_5s),
        stoppingDistance: baseline.braking.stopped && probe.braking.stopped
          ? percent(probe.braking.distance, baseline.braking.distance) : null,
        finalCornerSpeed: percent(probe.cornering.finalSpeed, baseline.cornering.finalSpeed),
        meanSlipAngle: percent(probe.cornering.meanSlipAngle, baseline.cornering.meanSlipAngle),
      },
    }
  })))
  return { schemaVersion: 2, brakingAxis: 'brakingTractionScale', attributes: ATTRIBUTES, deltas: DELTAS, baselines, samples }
}
