import { ROAD_GEOMETRY } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { mappedSplitIndex, SPLIT_CONTACT_WINDOW, SPLIT_JUNCTION_WINDOW, splitRoutes, splitSample, type SplitRoute } from '@/domain/race/splitRouteGeometry'
import type { VehicleStepContext } from '@/domain/race/trackContext'
import { nearestPathPoint } from '@/domain/track/pathBuilder'
import { roadGateGeometry, tangentAt } from '@/domain/track/trackGeometry'
import type { NearestPathPoint, RoadPath } from '@/domain/track/roadPathTypes'
import { isSafeRoadRecoverySample } from '@/domain/track/waterExposure'

type SplitCourse = Pick<RaceState, 'path' | 'reversed'>
type ArmCursor = NonNullable<RaceVehicle['splitArm']>

const splitRoadRadius = ROAD_GEOMETRY.onRoadRadius

interface SplitContact {
  readonly route: SplitRoute
  readonly cursor: ArmCursor
  readonly path: RoadPath
}

export function activeSplitContact(path: RoadPath, vehicle: RaceVehicle): SplitContact | undefined {
  const cursor = vehicle.splitArm
  if (!cursor) return undefined
  const route = splitRoutes(path).get(cursor.splitId)
  return route ? { route, cursor, path: route[cursor.arm] } : undefined
}

function signedAlong(position: Vector2, center: Vector2, tangent: Vector2): number {
  return (position.x - center.x) * tangent.x + (position.y - center.y) * tangent.y
}

function crossingTime(previous: Vector2, moved: Vector2, gate: { center: Vector2; tangent: Vector2 }, direction: number): number | undefined {
  const before = signedAlong(previous, gate.center, gate.tangent) * direction
  const after = signedAlong(moved, gate.center, gate.tangent) * direction
  return before < 0 && after >= 0 ? -before / (after - before) : undefined
}

function pointAt(previous: Vector2, moved: Vector2, fraction: number): Vector2 {
  return { x: previous.x + (moved.x - previous.x) * fraction, y: previous.y + (moved.y - previous.y) * fraction }
}

interface MouthChoice {
  readonly cursor: ArmCursor
  readonly time: number
  readonly alignment: number
}

function armAlignment(path: RoadPath, index: number, motion: Vector2, direction: number): number {
  const tangent = tangentAt(path, index)
  return direction * (motion.x * tangent.x + motion.y * tangent.y)
}

function prefersAlternate(original: NearestPathPoint, alternate: NearestPathPoint, alignment: { original: number; alternate: number }): boolean {
  if (alignment.alternate <= 0) return false
  if (alignment.original <= 0) return true
  if (alternate.distance !== original.distance) return alternate.distance < original.distance
  return alignment.alternate > alignment.original
}

/** Compare centerlines at the same swept cross-section before locking either arm. */
function armChoice(route: SplitRoute, crossing: Vector2, direction: number, motion: Vector2): Omit<MouthChoice, 'time'> | undefined {
  const mouth = direction < 0 ? route.reverse : route.forward
  // A steep detour can cross the gate well before its separation sample.
  // Compare both roads across the junction, then use the small contact window once locked.
  const original = nearestPathPoint(route.original, crossing, mouth.originalIndex, SPLIT_JUNCTION_WINDOW)
  const alternate = nearestPathPoint(route.alternate, crossing, mouth.alternateIndex, SPLIT_JUNCTION_WINDOW)
  if (!original || !alternate) return undefined
  const originalAlignment = armAlignment(route.original, original.index, motion, direction)
  const alternateAlignment = armAlignment(route.alternate, alternate.index, motion, direction)
  const chooseAlternate = prefersAlternate(original, alternate, { original: originalAlignment, alternate: alternateAlignment })
  const sample = chooseAlternate ? alternate : original
  const alignment = chooseAlternate ? alternateAlignment : originalAlignment
  if (sample.distance > splitRoadRadius || alignment <= 0) return undefined
  return {
    alignment,
    cursor: { splitId: route.split.id, arm: chooseAlternate ? 'alternate' : 'original', sampleIndex: sample.index },
  }
}

function forkCrossing(route: SplitRoute, previous: RaceVehicle, moved: RaceVehicle, direction: number): MouthChoice | undefined {
  const mouth = direction < 0 ? route.reverse : route.forward
  const time = crossingTime(previous, moved, mouth, direction)
  if (time === undefined) return undefined
  const motion = { x: moved.x - previous.x, y: moved.y - previous.y }
  const choice = armChoice(route, pointAt(previous, moved, time), direction, motion)
  return choice ? { ...choice, time } : undefined
}

function earlierChoice(candidate: MouthChoice, current: MouthChoice): boolean {
  if (candidate.time !== current.time) return candidate.time < current.time
  if (candidate.alignment !== current.alignment) return candidate.alignment > current.alignment
  return candidate.cursor.splitId < current.cursor.splitId
}

function enterSplit(course: SplitCourse, previous: RaceVehicle, moved: RaceVehicle): RaceVehicle {
  const junctions = splitSample(course.path, course.reversed, previous.pathIndex)?.junctions
  if (!junctions) return moved
  const direction = course.reversed ? -1 : 1
  let best: MouthChoice | undefined
  for (const route of junctions) {
    const candidate = forkCrossing(route, previous, moved, direction)
    if (candidate && (!best || earlierChoice(candidate, best))) best = candidate
  }
  return best ? { ...moved, splitArm: best.cursor } : moved
}

function legalJunctionExit(
  active: SplitContact, previous: RaceVehicle, moved: RaceVehicle,
  { path, lastEndpoint }: { path: RoadPath; lastEndpoint: boolean },
): boolean {
  const endpoint = lastEndpoint ? active.path.points.length - 1 : 0
  if (Math.abs(active.cursor.sampleIndex - endpoint) > SPLIT_CONTACT_WINDOW) return false
  const direction = lastEndpoint ? 1 : -1
  const trunkIndex = lastEndpoint ? active.route.split.exitIndex : active.route.split.entryIndex
  const gate = roadGateGeometry(path, trunkIndex)
  if (!gate) return false
  const time = crossingTime(previous, moved, gate, direction)
  if (time === undefined) return false
  const crossing = pointAt(previous, moved, time)
  return Math.hypot(crossing.x - gate.center.x, crossing.y - gate.center.y) <= splitRoadRadius
}

export function transitionSplitArm(course: SplitCourse, previous: RaceVehicle, moved: RaceVehicle, onRoad: boolean): RaceVehicle {
  if (!course.path.splits?.length) return moved
  const active = activeSplitContact(course.path, previous)
  if (!active) return enterSplit(course, previous, moved)
  if (!onRoad) return moved
  const { path } = course
  const last = legalJunctionExit(active, previous, moved, { path, lastEndpoint: true })
  if (!last && !legalJunctionExit(active, previous, moved, { path, lastEndpoint: false })) return moved
  const pathIndex = last ? active.route.split.exitIndex : active.route.split.entryIndex
  return { ...moved, pathIndex, splitArm: undefined, splitProgressIndex: undefined, splitPlan: undefined }
}

function projectedDistance(position: Vector2, center: RoadPath['points'][number], adjacent: RoadPath['points'][number] | undefined) {
  if (!adjacent) return { distance: center.distance, error: Infinity }
  const dx = adjacent.x - center.x
  const dy = adjacent.y - center.y
  const lengthSquared = dx * dx + dy * dy
  const t = lengthSquared > 0 ? clamp(signedAlong(position, center, { x: dx, y: dy }) / lengthSquared, 0, 1) : 0
  return {
    distance: center.distance + (adjacent.distance - center.distance) * t,
    error: (position.x - center.x - dx * t) ** 2 + (position.y - center.y - dy * t) ** 2,
  }
}

function distanceAlong(path: RoadPath, sample: NearestPathPoint, position: Vector2): number {
  const before = projectedDistance(position, sample.point, path.points[sample.index - 1])
  const after = projectedDistance(position, sample.point, path.points[sample.index + 1])
  return before.error < after.error ? before.distance : after.distance
}

type ArmProgress = Pick<RaceVehicle, 'splitProgressIndex' | 'pathIndex' | 'pathDistance' | 'splitArm'>

/** Keep the last legal cursor while a vehicle leaves the selected ribbon. */
export function projectSplitProgress(path: RoadPath, vehicle: RaceVehicle, context: VehicleStepContext): ArmProgress | undefined {
  const active = activeSplitContact(path, vehicle)
  if (!active) return undefined
  const { route, cursor } = active
  const sample = context.nearest
  const index = context.onRoad ? sample.index : cursor.sampleIndex
  const lastDistance = vehicle.splitProgressIndex === undefined ? active.path.points[index]?.distance ?? 0 : vehicle.pathDistance
  const distance = context.onRoad ? distanceAlong(active.path, sample, vehicle) : lastDistance
  const splitProgressIndex = mappedSplitIndex(route, cursor.arm, distance)
  const safeIndex = vehicle.grounded && context.onRoad && isSafeRoadRecoverySample(active.path, index)
    ? index : cursor.lastSafeSampleIndex
  return {
    splitProgressIndex, pathIndex: Math.round(splitProgressIndex), pathDistance: distance,
    splitArm: { ...cursor, sampleIndex: index, lastSafeSampleIndex: safeIndex },
  }
}
