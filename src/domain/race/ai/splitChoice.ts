import { AI_OVERTAKE, CAR_SPECS, DIFFICULTY_SPECS, SURFACE_SPECS, VEHICLE_TERRAIN_SPECS } from '@/domain/config'
import type { CarId } from '@/domain/model'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { signedTrunkSampleDelta, type SplitArm, type SplitRoute } from '@/domain/race/splitRouteGeometry'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { safeEntrySpeedAhead } from './cornerSpeed'

const ARM_SAMPLES = 16
const SPAN_MIDPOINT = 0.5
const EVEN_DRAW = 0.5
const CLOSE_FRACTION = 0.04
const forwardTimes = new WeakMap<RoadPath, Map<CarId, number>>()
const reverseTimes = new WeakMap<RoadPath, Map<CarId, number>>()

// Rate both roads with the same chassis and corner preview used in pursuit.
// Sample by distance on the resampled path, independent of author control count.
function estimateSeconds(path: RoadPath, carId: CarId, reversed: boolean): number {
  const car = CAR_SPECS[carId]
  const { pace, cornerSafety } = DIFFICULTY_SPECS.hard
  const preview = { car, carId, pace, useSharpBendSafety: true, fastCorners: true }
  const spans = path.points.length - 1
  const count = Math.min(spans, ARM_SAMPLES)
  let seconds = 0
  for (let sample = 0; sample < count; sample++) {
    const index = Math.floor((sample + SPAN_MIDPOINT) * spans / count)
    const point = path.points[index]
    if (!point) continue
    const speed = car.max * SURFACE_SPECS[point.surface].max * VEHICLE_TERRAIN_SPECS[carId][point.surface].max
    const entry = safeEntrySpeedAhead(path, index, reversed, cornerSafety, preview)
    seconds += path.totalLength / count / Math.min(speed, entry)
  }
  return seconds
}

function travelTime(path: RoadPath, car: CarId, reversed: boolean): number {
  const times = reversed ? reverseTimes : forwardTimes
  let cars = times.get(path)
  if (!cars) {
    cars = new Map()
    times.set(path, cars)
  }
  const cached = cars.get(car)
  if (cached !== undefined) return cached
  const estimate = estimateSeconds(path, car, reversed)
  cars.set(car, estimate)
  return estimate
}

function sampleSpacing(path: RoadPath): number {
  return path.totalLength / (path.closed ? path.points.length : path.points.length - 1)
}

// Pressure is temporary. Only consider traffic ahead that has chosen this fork.
// Cap the cost at one passing maneuver even if several cars bunch up.
function trafficDelay(race: RaceState, vehicle: RaceVehicle, route: SplitRoute, arm: SplitArm): number {
  const tuning = AI_OVERTAKE[race.difficulty]
  const spacing = sampleSpacing(race.path)
  let delay = 0
  for (const other of race.vehicles) {
    if (other.id === vehicle.id || other.finishedAt !== null || other.speed >= vehicle.speed) continue
    const choice = other.splitArm ?? other.splitPlan
    if (choice?.splitId !== route.split.id || choice.arm !== arm) continue
    const gap = signedTrunkSampleDelta(race.path, vehicle.pathIndex, other.pathIndex) * (race.reversed ? -spacing : spacing)
    if (gap <= 0 || gap >= tuning.triggerDistance) continue
    const closing = (vehicle.speed - other.speed) / vehicle.speed
    delay = Math.max(delay, tuning.laneHold * closing * (1 - gap / tuning.triggerDistance))
  }
  return delay
}

export function chooseSplitArm(race: RaceState, vehicle: RaceVehicle, route: SplitRoute, draw: number): SplitArm {
  const original = travelTime(route.original, vehicle.car, race.reversed) + trafficDelay(race, vehicle, route, 'original')
  const alternate = travelTime(route.alternate, vehicle.car, race.reversed) + trafficDelay(race, vehicle, route, 'alternate')
  // Only close calls use the seeded draw. The caller still consumes exactly one per fork.
  if (Math.abs(original - alternate) <= Math.min(original, alternate) * CLOSE_FRACTION) {
    return draw < EVEN_DRAW ? 'alternate' : 'original'
  }
  return original < alternate ? 'original' : 'alternate'
}
