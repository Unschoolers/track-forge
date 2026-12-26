import { ROAD_GEOMETRY } from '@/domain/config'
import type { Track, TrackPoint } from '@/domain/model'
import { buildRoadPath, trackPointSectionId, type RoadPath } from '@/domain/track/pathBuilder'
import { findRoadWaterExposure } from '@/domain/track/waterExposure'
import { EXTRA_NEARBY_GRID } from '@/domain/race/startGrid'

const cache = new WeakMap<readonly TrackPoint[], {
  terrain: Track['terrain']; routeKind: Track['routeKind']; reversed: boolean; path: RoadPath
}>()
const GRID_MARGIN_ROAD_WIDTHS = 0.5
const MAX_GRID_BACK = Math.max(...ROAD_GEOMETRY.startGrid.map(grid => grid.back), ...EXTRA_NEARBY_GRID.map(grid => grid.back))

function validateJumpApproaches(path: RoadPath, lips: RoadPath['roadSurface']['jumpLips']): string | undefined {
  for (const lip of lips) {
    if (lip.length < ROAD_GEOMETRY.surfaceWidth || lip.grade <= 0) return 'Jump ramp is too short or does not rise toward its lip.'
    // The reverse approach segment starts at the low vertex in authored order.
    const approachIndex = lip.direction === -1 ? lip.startIndex : lip.startIndex - 1
    const wrappedIndex = path.closed ? (approachIndex + path.points.length) % path.points.length : approachIndex
    if (path.points[wrappedIndex]?.structure !== 'surface') return 'Place a jump after an ordinary road approach.'
    const lipDistance = path.points[lip.afterIndex]?.distance ?? 0
    if (!path.closed && path.totalLength - lipDistance < ROAD_GEOMETRY.surfaceWidth * 2) return 'Leave more landing road before the finish.'
  }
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

function jumpSectionIds(points: readonly TrackPoint[]): ReadonlySet<string> {
  return new Set(points.flatMap((point, index) =>
    point.structure === 'jump' ? [trackPointSectionId(point, index)] : []))
}

function compiledJumpSections(path: RoadPath): ReadonlySet<string> {
  return new Set(path.points.filter(point => point.structure === 'jump').map(point => point.sectionId))
}

function jumpRunIds(path: RoadPath): ReadonlySet<string> {
  return new Set(path.points.flatMap((point, index) => {
    if (point.structure !== 'jump') return []
    const id = path.roadSurface.at(index).structureRunId
    return id ? [id] : []
  }))
}

/** Only jump tracks need the additional geometry checks; ordinary tracks keep their existing path. */
function validateRampPlacement(path: RoadPath, startDistance: number, lipRuns: ReadonlySet<string>, reversed: boolean): string | undefined {
  const jumpSegments = new Set<number>()
  for (const [index, point] of path.points.entries()) {
    if (point.structure !== 'jump') continue
    jumpSegments.add(point.segment)
    if (!lipRuns.has(path.roadSurface.at(index).structureRunId ?? '')) return 'Each jump needs a valid takeoff lip.'
    if (findRoadWaterExposure(path, index)) return 'Jump ramps must be placed on dry terrain.'
    if (jumpOverlapsStartGrid(path, startDistance, index, reversed)) return 'Move the start grid away from the jump ramp.'
  }
  if (path.crossings.some(crossing => jumpSegments.has(crossing.firstSegment) || jumpSegments.has(crossing.secondSegment))) {
    return 'Jump ramps cannot overlap a road crossing.'
  }
  return undefined
}

export function jumpValidationMessage(track: Track, compiledPath?: RoadPath): string | undefined {
  if (!track.points.some(point => point.structure === 'jump')) return undefined
  const reversed = track.routeKind !== 'point-to-point' && track.start?.reversed === true
  const path = jumpPath(track, reversed, compiledPath)
  const jumpSections = jumpSectionIds(track.points)
  const compiledSections = compiledJumpSections(path)
  if ([...jumpSections].some(id => !compiledSections.has(id))) return 'A jump section is too short or has no outgoing road.'
  const lips = path.roadSurface.jumpLips
  const runIds = jumpRunIds(path)
  if (!lips.length || runIds.size !== lips.length) return 'Each jump must end on ordinary surface road.'
  const lipRuns = new Set(lips.map(lip => lip.runId))
  const approachError = validateJumpApproaches(path, lips)
  if (approachError) return approachError
  const startDistance = path.closed ? path.totalLength * (track.start?.ratio ?? 0) : 0
  return validateRampPlacement(path, startDistance, lipRuns, reversed)
}
