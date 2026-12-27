import { ROAD_GEOMETRY } from '@/domain/config'
import type { RaceCameraHints, RaceState, RaceVehicle } from '@/domain/race/raceState'
import type { RandomSource } from '@/domain/race/randomSource'
import { signedTrunkSampleDelta, SPLIT_APPROACH_SAMPLES, SPLIT_CONTACT_WINDOW, splitRoutes, type SplitRoute } from '@/domain/race/splitRouteGeometry'
import { buildRaceCameraHints, type VehicleStepContext } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { nearestPathPoint } from '@/domain/track/pathBuilder'

const BRANCH_CHANCE = 0.5
const GUIDANCE_JOIN_SAMPLES = 10

function nextFork(race: RaceState, vehicle: RaceVehicle): SplitRoute | undefined {
  let nearest: SplitRoute | undefined
  let distance = SPLIT_APPROACH_SAMPLES
  for (const route of splitRoutes(race.path).values()) {
    const entry = race.reversed ? route.split.exitIndex : route.split.entryIndex
    const gap = signedTrunkSampleDelta(race.path, vehicle.pathIndex, entry) * (race.reversed ? -1 : 1)
    if (gap < 0 || gap > distance) continue
    nearest = route
    distance = gap
  }
  return nearest
}

function missedMouth(race: RaceState, vehicle: RaceVehicle): boolean {
  const plan = vehicle.splitPlan
  const route = plan ? splitRoutes(race.path).get(plan.splitId) : undefined
  if (!route) return true
  const mouth = route.split.entryIndex + (race.reversed ? route.reverse : route.forward).originalIndex
  const beyond = signedTrunkSampleDelta(race.path, mouth, vehicle.pathIndex) * (race.reversed ? -1 : 1)
  return beyond > SPLIT_CONTACT_WINDOW
}

export function planRivalSplit(race: RaceState, vehicle: RaceVehicle, random: RandomSource): RaceVehicle {
  if (!race.path.splits?.length || vehicle.splitArm) return vehicle
  if (vehicle.splitPlan && !missedMouth(race, vehicle)) return vehicle
  const route = nextFork(race, vehicle)
  if (!route) return vehicle.splitPlan ? { ...vehicle, splitPlan: undefined } : vehicle
  const arm = random.next() < BRANCH_CHANCE ? 'alternate' : 'original'
  return { ...vehicle, splitPlan: { splitId: route.split.id, arm } }
}

function guidanceIndex(trunk: RoadPath, route: SplitRoute, vehicle: RaceVehicle): number | undefined {
  const { split, guidance } = route
  const cursor = vehicle.splitArm
  if (cursor?.splitId === split.id && cursor.arm === 'alternate') return guidance.first + cursor.sampleIndex
  if (cursor) return undefined
  const before = signedTrunkSampleDelta(trunk, split.entryIndex, vehicle.pathIndex)
  if (before <= 0 && guidance.first + before >= 0) return guidance.first + before
  const after = signedTrunkSampleDelta(trunk, split.exitIndex, vehicle.pathIndex)
  if (after >= 0 && guidance.last + after < guidance.path.points.length) return guidance.last + after
  return undefined
}

function plannedIndex(race: RaceState, route: SplitRoute, vehicle: RaceVehicle): number | undefined {
  const index = guidanceIndex(race.path, route, vehicle)
  if (index !== undefined || vehicle.splitArm || vehicle.splitPlan?.splitId !== route.split.id) return index
  // The centerlines still overlap between the anchor and the directional mouth.
  const mouth = race.reversed ? route.reverse : route.forward
  const originalIndex = vehicle.pathIndex - route.split.entryIndex
  const endpoint = race.reversed ? route.original.points.length - 1 : 0
  const alternateEndpoint = race.reversed ? route.alternate.points.length - 1 : 0
  const ratio = (originalIndex - endpoint) / (mouth.originalIndex - endpoint)
  if (ratio < 0 || ratio > 1 || !Number.isFinite(ratio)) return undefined
  return route.guidance.first + Math.round(alternateEndpoint + ratio * (mouth.alternateIndex - alternateEndpoint))
}

function trunkRivals(race: RaceState): readonly RaceVehicle[] {
  const rivals: RaceVehicle[] = []
  for (const other of race.vehicles) {
    const cursor = other.splitArm
    if (cursor?.arm !== 'alternate') {
      rivals.push(other)
      continue
    }
    const route = splitRoutes(race.path).get(cursor.splitId)
    if (!route || !nearAlternateExit(route, cursor.sampleIndex, race.reversed)) continue
    const junction = race.reversed ? route.split.entryIndex : route.split.exitIndex
    const match = nearestPathPoint(race.path, other, junction, GUIDANCE_JOIN_SAMPLES)
    if (match && match.distance <= ROAD_GEOMETRY.onRoadRadius) rivals.push({ ...other, pathIndex: match.index })
  }
  return rivals
}

function nearAlternateExit(route: SplitRoute, index: number, reversed: boolean): boolean {
  const exit = reversed ? 0 : route.alternate.points.length - 1
  return Math.abs(index - exit) <= GUIDANCE_JOIN_SAMPLES
}

function originalRivalGuidanceIndex(race: RaceState, route: SplitRoute, vehicle: RaceVehicle): number | undefined {
  if (vehicle.splitArm?.arm !== 'original' || vehicle.splitArm.splitId !== route.split.id) return undefined
  const exitIndex = race.reversed ? route.split.entryIndex : route.split.exitIndex
  if (Math.abs(vehicle.pathIndex - exitIndex) > GUIDANCE_JOIN_SAMPLES) return undefined
  const alternateExit = race.reversed ? 0 : route.alternate.points.length - 1
  const match = nearestPathPoint(route.alternate, vehicle, alternateExit, GUIDANCE_JOIN_SAMPLES)
  return match ? route.guidance.first + match.index : undefined
}

function guidanceRivals(race: RaceState, route: SplitRoute): RaceVehicle[] {
  const rivals: RaceVehicle[] = []
  for (const other of race.vehicles) {
    const index = guidanceIndex(race.path, route, other) ?? originalRivalGuidanceIndex(race, route, other)
    const point = index === undefined ? undefined : route.guidance.path.points[index]
    if (index === undefined || !point) continue
    const inApproach = index < route.guidance.first
    const onExit = index > route.guidance.last
    if (inApproach && route.guidance.first - index > GUIDANCE_JOIN_SAMPLES) continue
    if (onExit && index - route.guidance.last > GUIDANCE_JOIN_SAMPLES) continue
    if (Math.hypot(other.x - point.x, other.y - point.y) > ROAD_GEOMETRY.onRoadRadius) continue
    rivals.push({ ...other, pathIndex: index })
  }
  return rivals
}

function guidanceContext(context: VehicleStepContext, point: RoadPath['points'][number], index: number, vehicle: RaceVehicle) {
  return { ...context, nearest: { point, index, distance: Math.hypot(vehicle.x - point.x, vehicle.y - point.y) } }
}

function alternateRivalGuidance(race: RaceState, vehicle: RaceVehicle, context: VehicleStepContext) {
  const choice = vehicle.splitArm ?? vehicle.splitPlan
  if (choice?.arm !== 'alternate') return undefined
  const route = splitRoutes(race.path).get(choice.splitId)
  if (!route) return undefined
  const index = plannedIndex(race, route, vehicle)
  const point = index === undefined ? undefined : route.guidance.path.points[index]
  if (index === undefined || !point) return undefined
  return { path: route.guidance.path, vehicle: { ...vehicle, pathIndex: index }, others: guidanceRivals(race, route),
    context: guidanceContext(context, point, index, vehicle) }
}

function originalRivalContext(race: RaceState, vehicle: RaceVehicle, context: VehicleStepContext): VehicleStepContext {
  const cursor = vehicle.splitArm
  if (cursor?.arm !== 'original') return context
  const route = splitRoutes(race.path).get(cursor.splitId)
  if (!route) return context
  const index = route.split.entryIndex + context.nearest.index
  const point = race.path.points[index] ?? context.nearest.point
  return { ...context, nearest: { ...context.nearest, index, point } }
}

export function rivalRouteGuidance(race: RaceState, vehicle: RaceVehicle, context: VehicleStepContext) {
  if (!race.path.splits?.length) return { path: race.path, vehicle, others: race.vehicles, context }
  return alternateRivalGuidance(race, vehicle, context) ?? {
    path: race.path, vehicle, others: trunkRivals(race), context: originalRivalContext(race, vehicle, context),
  }
}

export function buildSplitCameraHints(
  path: RoadPath, player: RaceVehicle, reversed: boolean, previous?: RaceCameraHints, dt = 0,
): RaceCameraHints {
  if (player.splitArm?.arm !== 'alternate') return buildRaceCameraHints(path, player, reversed, previous, dt)
  const route = splitRoutes(path).get(player.splitArm.splitId)
  if (!route) return buildRaceCameraHints(path, player, reversed, previous, dt)
  return buildRaceCameraHints(route.guidance.path, { ...player, pathIndex: route.guidance.first + player.splitArm.sampleIndex }, reversed, previous, dt)
}
