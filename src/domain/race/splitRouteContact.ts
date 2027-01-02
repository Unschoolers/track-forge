import { cachedRaceRoadContact } from '@/domain/race/raceRoadContactCache'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { SPLIT_CONTACT_WINDOW, splitSample } from '@/domain/race/splitRouteGeometry'
import type { VehicleStepContext } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/roadPathTypes'

export function splitRoadContact(track: { path: RoadPath }, vehicle: RaceVehicle, pathIndex: number): VehicleStepContext {
  const { x, y, z, player, grounded } = vehicle
  // Only the committed arm may use its own spatial index after leaving the local window.
  // Approach pavement stays local so nearby bends cannot make a fork decision.
  const position = { x, y, z, player, grounded, pathIndex }
  const contact = cachedRaceRoadContact(track, position, SPLIT_CONTACT_WINDOW, !vehicle.splitArm)
  if (!contact.onRoad || Math.abs(contact.nearest.index - pathIndex) <= SPLIT_CONTACT_WINDOW) return contact
  // A distant endpoint alone cannot count as rejoining before the merge.
  if (contact.nearest.index > 0 && contact.nearest.index < track.path.points.length - 1) return contact
  return cachedRaceRoadContact(track, position, SPLIT_CONTACT_WINDOW, true)
}

/** Let the car use the joined asphalt before either arm has a legal mouth crossing. */
export function alternativeForkSupport(race: RaceState, vehicle: RaceVehicle, trunk: VehicleStepContext): VehicleStepContext {
  const approaches = splitSample(race.path, race.reversed, vehicle.pathIndex)?.approaches
  if (!approaches) return trunk
  let support = trunk
  for (const { split, index } of approaches) {
    const candidate = splitRoadContact(split, vehicle, index)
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
