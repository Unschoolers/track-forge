import { clamp } from '@/domain/geometry/math'
import { cachedRaceRoadContact } from '@/domain/race/raceRoadContactCache'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { signedTrunkSampleDelta, SPLIT_CONTACT_WINDOW, splitRoutes, type SplitRoute } from '@/domain/race/splitRouteGeometry'
import type { VehicleStepContext } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/roadPathTypes'

export function splitRoadContact(track: { path: RoadPath }, vehicle: RaceVehicle, pathIndex: number): VehicleStepContext {
  const { x, y, z, player, grounded } = vehicle
  return cachedRaceRoadContact(track, { x, y, z, player, grounded, pathIndex }, SPLIT_CONTACT_WINDOW, true)
}

function approachSample(race: RaceState, vehicle: RaceVehicle, route: SplitRoute): number | undefined {
  const { split, forward, reverse, alternate } = route
  const direction = race.reversed ? -1 : 1
  const mouth = race.reversed ? reverse : forward
  const entry = race.reversed ? split.exitIndex : split.entryIndex
  const fromEntry = signedTrunkSampleDelta(race.path, entry, vehicle.pathIndex) * direction
  const mouthDistance = Math.abs(entry - split.entryIndex - mouth.originalIndex)
  if (fromEntry < -SPLIT_CONTACT_WINDOW || fromEntry > mouthDistance + SPLIT_CONTACT_WINDOW) return undefined
  const alternateEntry = race.reversed ? alternate.points.length - 1 : 0
  const ratio = clamp(fromEntry / Math.max(1, mouthDistance), 0, 1)
  return Math.round(alternateEntry + ratio * (mouth.alternateIndex - alternateEntry))
}

/** Let the car use the joined asphalt before either arm has a legal mouth crossing. */
export function alternativeForkSupport(race: RaceState, vehicle: RaceVehicle, trunk: VehicleStepContext): VehicleStepContext {
  let support = trunk
  for (const route of splitRoutes(race.path).values()) {
    const index = approachSample(race, vehicle, route)
    if (index === undefined) continue
    const candidate = splitRoadContact(route.split, vehicle, index)
    if (candidate.onRoad && (!support.onRoad || candidate.nearest.distance < support.nearest.distance)) support = candidate
  }
  if (support === trunk) return trunk
  return {
    ...support,
    nearest: {
      ...support.nearest, index: trunk.nearest.index,
      point: { ...support.nearest.point, distance: trunk.nearest.point.distance },
    },
  }
}
