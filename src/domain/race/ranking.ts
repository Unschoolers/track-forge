import type { RouteKind } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'

export function raceProgress(
  vehicle: RaceVehicle,
  pathLength: number,
  startPathIndex = 0,
  reversed = false,
  routeKind: RouteKind = 'circuit',
): number {
  const index = vehicle.splitProgressIndex ?? vehicle.pathIndex
  if (routeKind === 'point-to-point') return Math.max(0, Math.min(pathLength - 1, index))
  const length = Math.max(1, pathLength)
  const offset = reversed
    ? startPathIndex - index
    : index - startPathIndex
  let progress = ((offset % length) + length) % length
  // A car on its grid approach is behind the line, not almost one lap ahead.
  if (vehicle.gridApproach && vehicle.lap === 0 && vehicle.nextSector === 1 && progress >= length * 0.75) progress -= length
  return vehicle.lap * length + progress
}

export function rankVehicles(
  vehicles: readonly RaceVehicle[],
  pathLength: number,
  startPathIndex = 0,
  reversed = false,
  routeKind: RouteKind = 'circuit',
): readonly RaceVehicle[] {
  return vehicles
    .map((vehicle, gridIndex) => ({ vehicle, gridIndex }))
    .sort((left, right) => {
      const leftFinished = left.vehicle.finishedAt !== null
      const rightFinished = right.vehicle.finishedAt !== null
      if (leftFinished !== rightFinished) return leftFinished ? -1 : 1
      if (leftFinished && rightFinished) {
        const timeDifference =
          (left.vehicle.finishedAt ?? 0) - (right.vehicle.finishedAt ?? 0)
        return timeDifference || left.gridIndex - right.gridIndex
      }
      const lapDifference = right.vehicle.lap - left.vehicle.lap
      if (lapDifference !== 0) return lapDifference
      const sectorDifference = right.vehicle.nextSector - left.vehicle.nextSector
      if (sectorDifference !== 0) return sectorDifference
      const progressDifference =
        raceProgress(right.vehicle, pathLength, startPathIndex, reversed, routeKind) -
        raceProgress(left.vehicle, pathLength, startPathIndex, reversed, routeKind)
      return progressDifference || left.gridIndex - right.gridIndex
    })
    .map(({ vehicle }) => vehicle)
}
