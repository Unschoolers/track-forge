import { ROAD_GEOMETRY } from '@/domain/config'
import type { Track, TrackPoint } from '@/domain/model'
import { buildRoadPath, trackPointSectionId, type RoadPath } from '@/domain/track/pathBuilder'
import { findRoadWaterExposure } from '@/domain/track/waterExposure'
import { EXTRA_NEARBY_GRID } from '@/domain/race/startGrid'

const cache = new WeakMap<readonly TrackPoint[], { terrain: Track['terrain']; routeKind: Track['routeKind']; path: RoadPath }>()
const MAX_GRID_BACK = Math.max(...ROAD_GEOMETRY.startGrid.map(grid => grid.back), ...EXTRA_NEARBY_GRID.map(grid => grid.back))

function validateJumpApproaches(path: RoadPath, lips: RoadPath['roadSurface']['jumpLips']): string | undefined {
  for (const lip of lips) {
    if (lip.length < ROAD_GEOMETRY.surfaceWidth || lip.grade <= 0) return 'Jump ramp is too short or does not rise toward its lip.'
    const approachIndex = lip.startIndex === 0 ? path.closed ? path.points.length - 1 : -1 : lip.startIndex - 1
    if (path.points[approachIndex]?.structure !== 'surface') return 'Place a jump after an ordinary road approach.'
    const lipDistance = path.points[lip.afterIndex]?.distance ?? 0
    if (!path.closed && path.totalLength - lipDistance < ROAD_GEOMETRY.surfaceWidth * 2) return 'Leave more landing road before the finish.'
  }
  return undefined
}

function jumpPath(track: Track, compiledPath?: RoadPath): RoadPath {
  if (compiledPath) return compiledPath
  const cached = cache.get(track.points)
  if (cached && cached.terrain === track.terrain && cached.routeKind === track.routeKind) return cached.path
  const path = buildRoadPath(track.points, track.terrain, undefined, track.routeKind)
  cache.set(track.points, { terrain: track.terrain, routeKind: track.routeKind, path })
  return path
}

function jumpOverlapsStartGrid(path: RoadPath, startDistance: number, jumpDistance: number): boolean {
  const approachDistance = startDistance - jumpDistance
  const aheadOfGrid = path.closed ? (approachDistance + path.totalLength) % path.totalLength : approachDistance
  return aheadOfGrid >= 0 && aheadOfGrid <= MAX_GRID_BACK + ROAD_GEOMETRY.surfaceWidth / 2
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
function validateRampPlacement(path: RoadPath, startDistance: number, lipRuns: ReadonlySet<string>): string | undefined {
  const jumpSegments = new Set<number>()
  for (const [index, point] of path.points.entries()) {
    if (point.structure !== 'jump') continue
    jumpSegments.add(point.segment)
    if (!lipRuns.has(path.roadSurface.at(index).structureRunId ?? '')) return 'Each jump needs a valid takeoff lip.'
    if (findRoadWaterExposure(path, index)) return 'Jump ramps must be placed on dry terrain.'
    if (jumpOverlapsStartGrid(path, startDistance, point.distance)) return 'Move the start grid away from the jump ramp.'
  }
  if (path.crossings.some(crossing => jumpSegments.has(crossing.firstSegment) || jumpSegments.has(crossing.secondSegment))) {
    return 'Jump ramps cannot overlap a road crossing.'
  }
  return undefined
}

export function jumpValidationMessage(track: Track, compiledPath?: RoadPath): string | undefined {
  if (!track.points.some(point => point.structure === 'jump')) return undefined
  if (track.routeKind !== 'point-to-point' && track.start?.reversed) return 'Jump ramps must be raced in the forward direction.'
  const path = jumpPath(track, compiledPath)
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
  return validateRampPlacement(path, startDistance, lipRuns)
}
