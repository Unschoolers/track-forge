import { forwardRecoveryDistance, pendingGateProgress, type RecoveryCourse } from '@/domain/race/recoveryCheckpoints'
import type { RaceVehicle } from '@/domain/race/raceState'
import { mappedSplitIndex, trunkSample } from '@/domain/race/splitRouteGeometry'
import { activeSplitContact } from '@/domain/race/splitRouteMotion'
import { resetVehicleToTrack } from '@/domain/race/trackContext'
import { isSafeRoadRecoverySample } from '@/domain/track/waterExposure'

type ActiveSplit = NonNullable<ReturnType<typeof activeSplitContact>>

export function restoreSplitFrame(vehicle: RaceVehicle, previous: RaceVehicle): RaceVehicle {
  if (!vehicle.splitArm && !previous.splitArm) return vehicle
  return {
    ...vehicle, splitArm: previous.splitArm, splitProgressIndex: previous.splitProgressIndex, splitPlan: previous.splitPlan,
    pathIndex: previous.pathIndex, pathDistance: previous.pathDistance, lastRoadContactIndex: previous.lastRoadContactIndex,
  }
}

function beforePendingGate(course: RecoveryCourse, vehicle: RaceVehicle, index: number): boolean {
  return forwardRecoveryDistance(course.startPathIndex, index, course.path.points.length, course.reversed, course.path.closed) <
    pendingGateProgress(course, vehicle.nextSector)
}

function recoverOnArm(course: RecoveryCourse, vehicle: RaceVehicle, active: ActiveSplit): RaceVehicle | undefined {
  const { route, cursor, path } = active
  const index = cursor.lastSafeSampleIndex
  const point = index === undefined ? undefined : path.points[index]
  if (index === undefined || !point || !isSafeRoadRecoverySample(path, index)) return undefined
  const splitProgressIndex = mappedSplitIndex(route, cursor.arm, point.distance)
  if (!beforePendingGate(course, vehicle, splitProgressIndex)) return undefined
  const reset = resetVehicleToTrack({ ...vehicle, pathIndex: cursor.sampleIndex }, path, { pathIndex: index, reversed: course.reversed })
  return {
    ...reset, splitProgressIndex, pathIndex: Math.round(splitProgressIndex), lastRoadContactIndex: vehicle.lastRoadContactIndex,
    splitArm: { ...cursor, sampleIndex: index }, waterRecoveryProtected: false,
  }
}

function approachRecoveryIndex(course: RecoveryCourse, vehicle: RaceVehicle, active: ActiveSplit): number | undefined {
  const { path, reversed, startPathIndex } = course
  const entry = reversed ? active.route.split.exitIndex : active.route.split.entryIndex
  const steps = forwardRecoveryDistance(startPathIndex, entry, path.points.length, reversed, path.closed)
  for (let step = 1; step <= steps; step++) {
    const index = trunkSample(path, entry + (reversed ? step : -step))
    if (beforePendingGate(course, vehicle, index) && isSafeRoadRecoverySample(path, index)) return index
  }
  return undefined
}

export function resetOnSplit(course: RecoveryCourse, vehicle: RaceVehicle): RaceVehicle | undefined {
  const active = activeSplitContact(course.path, vehicle)
  if (!active) return undefined
  const contact = recoverOnArm(course, vehicle, active)
  if (contact) return contact
  const approach = approachRecoveryIndex(course, vehicle, active)
  return resetVehicleToTrack({
    ...vehicle, splitArm: undefined, splitPlan: undefined, splitProgressIndex: undefined, waterRecoveryProtected: approach === undefined,
  }, course.path, { pathIndex: approach ?? course.startPathIndex, reversed: course.reversed })
}
