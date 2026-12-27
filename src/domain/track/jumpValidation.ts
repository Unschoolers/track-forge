import { ROAD_GEOMETRY } from '@/domain/config'
import type { Track, TrackPoint, Vector2 } from '@/domain/model'
import { buildRoadPath, trackPointSectionId, type RoadPath, type RoadPathPoint } from '@/domain/track/pathBuilder'
import type { JumpLip } from '@/domain/track/roadSurface'
import { findRoadWaterExposure } from '@/domain/track/waterExposure'
import { EXTRA_NEARBY_GRID } from '@/domain/race/startGrid'

const cache = new WeakMap<readonly TrackPoint[], {
  terrain: Track['terrain']; routeKind: Track['routeKind']; reversed: boolean; path: RoadPath
}>()
const GRID_MARGIN_ROAD_WIDTHS = 0.5
const MAX_GRID_BACK = Math.max(...ROAD_GEOMETRY.startGrid.map(grid => grid.back), ...EXTRA_NEARBY_GRID.map(grid => grid.back))

interface JumpIssue {
  readonly message: string
  readonly position: Vector2
  readonly sectionId: string
}

function approachMessage(path: RoadPath, lip: JumpLip): string | undefined {
  if (lip.length < ROAD_GEOMETRY.surfaceWidth) return 'Lengthen the jump ramp.'
  if (lip.grade <= 0) return 'Adjust the jump ramp so it rises toward its lip.'
  // The reverse approach segment starts at the low vertex in authored order.
  const approachIndex = lip.direction === -1 ? lip.startIndex : lip.startIndex - 1
  const wrappedIndex = path.closed ? (approachIndex + path.points.length) % path.points.length : approachIndex
  if (path.points[wrappedIndex]?.structure !== 'surface') return 'Place a jump after an ordinary road approach.'
  const lipDistance = path.points[lip.afterIndex]?.distance ?? 0
  if (!path.closed && path.totalLength - lipDistance < ROAD_GEOMETRY.surfaceWidth * 2) return 'Leave more landing road before the finish.'
  return undefined
}

function jumpPath(track: Track, reversed: boolean, compiledPath?: RoadPath): RoadPath {
  if (compiledPath) return compiledPath
  const cached = cache.get(track.points)
  if (cached && cached.terrain === track.terrain && cached.routeKind === track.routeKind && cached.reversed === reversed) return cached.path
  const path = buildRoadPath(track.points, track.terrain, undefined, track.routeKind, reversed)
  cache.set(track.points, { terrain: track.terrain, routeKind: track.routeKind, reversed, path })
  return path
}

function jumpOverlapsStartGrid(path: RoadPath, startDistance: number, index: number, reversed: boolean): boolean {
  const jumpDistance = path.points[index]?.distance ?? 0
  const approachDistance = reversed ? jumpDistance - startDistance : startDistance - jumpDistance
  const distanceBehindStart = path.closed ? (approachDistance + path.totalLength) % path.totalLength : approachDistance
  if (distanceBehindStart >= 0 && distanceBehindStart <= MAX_GRID_BACK + ROAD_GEOMETRY.surfaceWidth * GRID_MARGIN_ROAD_WIDTHS) return true
  // In reverse, a segment that contains the start can have its authored sample
  // ahead of the grid. Include the segment through its low end at the seam.
  if (!reversed || !path.closed) return false
  const segmentEnd = path.points[index + 1]?.distance ?? path.totalLength
  return distanceBehindStart + (segmentEnd - jumpDistance) >= path.totalLength
}

function* missingJumpSections(track: Track, path: RoadPath): Generator<JumpIssue, void> {
  const compiledSections = new Set(path.points.filter(point => point.structure === 'jump').map(point => point.sectionId))
  for (const [index, point] of track.points.entries()) {
    if (point.structure !== 'jump') continue
    const sectionId = trackPointSectionId(point, index)
    if (!compiledSections.has(sectionId)) {
      yield { message: 'A jump section is too short or has no outgoing road.', position: { x: point.x, y: point.y }, sectionId }
    }
  }
}

function jumpRuns(path: RoadPath): ReadonlyMap<string, RoadPathPoint> {
  const runs = new Map<string, RoadPathPoint>()
  for (const [index, point] of path.points.entries()) {
    if (point.structure !== 'jump') continue
    const runId = path.roadSurface.at(index).structureRunId
    if (runId && !runs.has(runId)) runs.set(runId, point)
  }
  return runs
}

function locatedJumpIssue(message: string, point: RoadPathPoint, position: Vector2 = point): JumpIssue {
  return { message, position: { x: position.x, y: position.y }, sectionId: point.sectionId }
}

function* lipIssues(path: RoadPath, runs: ReadonlyMap<string, RoadPathPoint>, lipRuns: ReadonlySet<string>): Generator<JumpIssue, void> {
  for (const [id, point] of runs) {
    if (!lipRuns.has(id)) yield locatedJumpIssue('Each jump must end on ordinary surface road.', point)
  }
  for (const lip of path.roadSurface.jumpLips) {
    const message = approachMessage(path, lip)
    const point = runs.get(lip.runId)
    if (message && point) yield locatedJumpIssue(message, point, lip.center)
  }
}

function* rampPlacementIssues(path: RoadPath, startDistance: number, lipRuns: ReadonlySet<string>, reversed: boolean): Generator<JumpIssue, void> {
  const missingRuns = new Set<string>()
  const wetRuns = new Set<string>()
  const gridRuns = new Set<string>()
  for (const [index, point] of path.points.entries()) {
    if (point.structure !== 'jump') continue
    const runId = path.roadSurface.at(index).structureRunId
    if (!runId && !missingRuns.has(point.sectionId)) {
      missingRuns.add(point.sectionId)
      yield locatedJumpIssue('Each jump needs a valid takeoff lip.', point)
    }
    if (!runId || !lipRuns.has(runId)) continue
    if (!wetRuns.has(runId) && findRoadWaterExposure(path, index)) {
      wetRuns.add(runId)
      yield locatedJumpIssue('Jump ramps must be placed on dry terrain.', point)
    }
    if (!gridRuns.has(runId) && jumpOverlapsStartGrid(path, startDistance, index, reversed)) {
      gridRuns.add(runId)
      yield locatedJumpIssue('Move the start grid away from the jump ramp.', point)
    }
  }
}

function* rampCrossingIssues(path: RoadPath): Generator<JumpIssue, void> {
  const markedRuns = new Set<string>()
  for (const crossing of path.crossings) {
    for (const index of [crossing.firstPathIndex, crossing.secondPathIndex]) {
      const point = path.points[index]
      if (point?.structure !== 'jump') continue
      const id = path.roadSurface.at(index).structureRunId ?? point.sectionId
      if (markedRuns.has(id)) continue
      markedRuns.add(id)
      yield locatedJumpIssue('Jump ramps cannot overlap a road crossing.', point, crossing.position)
    }
  }
}

/** Only jump tracks need the additional geometry checks. */
export function* jumpValidationIssues(track: Track, compiledPath?: RoadPath): Generator<JumpIssue, void> {
  if (!track.points.some(point => point.structure === 'jump')) return
  const reversed = track.routeKind !== 'point-to-point' && track.start?.reversed === true
  const path = jumpPath(track, reversed, compiledPath)
  yield* missingJumpSections(track, path)
  const runs = jumpRuns(path)
  const lipRuns = new Set(path.roadSurface.jumpLips.map(lip => lip.runId))
  yield* lipIssues(path, runs, lipRuns)
  const startDistance = path.closed ? path.totalLength * (track.start?.ratio ?? 0) : 0
  yield* rampPlacementIssues(path, startDistance, lipRuns, reversed)
  yield* rampCrossingIssues(path)
}

export function jumpValidationMessage(track: Track, compiledPath?: RoadPath): string | undefined {
  const first = jumpValidationIssues(track, compiledPath).next()
  return first.done ? undefined : first.value.message
}
