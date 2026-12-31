import { driftRoadIssue } from './driftTrack'
import { isTreeSeason } from '@/domain/track/treeSeason'
import { normalizeSceneryTransform, type SceneryTransform } from '@/domain/track/sceneryTransform'
import { ROAD_GEOMETRY, TRACK_CLOSE_DISTANCE } from '@/domain/config'
import {
  normalizeRouteKind,
  isLightingMode,
  isSurfaceId,
  type RouteKind,
  type Track,
  type Vector2,
} from '@/domain/model'
import { jumpValidationIssues, jumpValidationMessage } from '@/domain/track/jumpValidation'
import { trackPointSectionId, type RoadPath } from '@/domain/track/pathBuilder'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import { MAX_ROAD_CONTROL_LENGTH, roadControlLength } from '@/domain/track/roadLength'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { roadSplitValidationIssues, roadSplitValidationMessage } from './roadSplits'

const geometry = new TrackGeometryService()

export type TrackValidationCode =
  | 'ready'
  | 'too-few-points'
  | 'open-loop'
  | 'too-short'
  | 'road-too-long'
  | 'missing-checkpoints'
  | 'invalid-jump'
  | 'invalid-split'
  | 'invalid-data'

export interface TrackValidationResult {
  readonly ready: boolean
  readonly code: TrackValidationCode
  readonly message: string
}

export interface TrackIssue {
  readonly message: string
  readonly position?: Vector2
  readonly sectionId?: string
}

const TOO_SHORT = 'Track is too short'
const MISSING_CHECKPOINTS = 'Incomplete track · Add a checkpoint in the editor'
// The open grid begins on the first sample. Allow one road width either side of a mid-route gate.
const SPRINT_WIDTHS = 2
export const MINIMUM_EDITOR_SPRINT_LENGTH = ROAD_GEOMETRY.edgeWidth * SPRINT_WIDTHS

function isFiniteVector(value: Vector2): boolean {
  return Number.isFinite(value.x) && Number.isFinite(value.y)
}

function validSceneryPlacement(value: Vector2 & SceneryTransform): boolean {
  return isFiniteVector(value) && normalizeSceneryTransform(value) !== undefined
}

function invalidSceneryIssue(track: Track): TrackIssue | undefined {
  const invalidTree = track.trees.find(tree =>
    !validSceneryPlacement(tree) || (tree.season !== undefined && !isTreeSeason(tree.season)))
  const invalid = invalidTree ?? track.scenery?.find(item => !validSceneryPlacement(item))
  if (!invalid) return undefined
  const position = isFiniteVector(invalid) ? { x: invalid.x, y: invalid.y } : undefined
  return {
    message: invalidTree ? 'Remove or replace the invalid tree' : 'Remove or replace the invalid scenery item',
    ...(position ? { position } : {}),
  }
}

function trackDataIssue(track: Track): TrackIssue | undefined {
  if (!track.name.trim().length) return { message: 'Name the track in the editor menu' }
  if (!isLightingMode(track.lighting)) return { message: 'Reopen or re-import the track to restore its lighting' }
  const index = track.points.findIndex(point => !isFiniteVector(point) || !isSurfaceId(point.surface))
  const point = track.points[index]
  if (!point) return invalidSceneryIssue(track)
  return {
    sectionId: trackPointSectionId(point, index),
    ...(isFiniteVector(point)
      ? { message: 'Paint the marked road with a valid surface', position: { x: point.x, y: point.y } }
      : { message: 'Remove or redraw the road point with an invalid position' }),
  }
}

function circuitIsOpen(first: Vector2 | undefined, last: Vector2 | undefined): boolean {
  return !first || !last || Math.hypot(first.x - last.x, first.y - last.y) >= TRACK_CLOSE_DISTANCE
}

/** Validate authored controls before expanding them into sampled road geometry. */
function validateTrackLayout(track: Track): TrackValidationResult | undefined {
  const pointToPoint = normalizeRouteKind(track.routeKind) === 'point-to-point'
  if (track.points.length < (pointToPoint ? 2 : 9)) {
    return {
      ready: false,
      code: 'too-few-points',
      message: pointToPoint ? 'Add more road to complete the route' : 'Add more road to complete the circuit',
    }
  }

  if (roadControlLength(track) > MAX_ROAD_CONTROL_LENGTH) {
    return { ready: false, code: 'road-too-long', message: 'Road is too long. Shorten it to race.' }
  }

  const first = track.points[0]
  const last = track.points.at(-1)
  if (!pointToPoint && circuitIsOpen(first, last)) {
    return {
      ready: false,
      code: 'open-loop',
      message: 'Close the circuit to make it race ready',
    }
  }

  if (pointToPoint && first && last && first.x === last.x && first.y === last.y) {
    return { ready: false, code: 'invalid-data', message: 'Start and finish must be distinct' }
  }

  return undefined
}

function hasUsableCheckpoint(track: Track, path: RoadPath, routeKind: RouteKind): boolean {
  const count = resolveRecoveryCheckpoints(path, track.recoveryCheckpoints).length
  // Resolution excludes the open finish. The start can exclude at most one more sample.
  if (count !== 1) return count > 1

  const race = createRace({
    path,
    routeKind,
    startRatio: track.start?.ratio,
    reversed: track.start?.reversed,
    recoveryCheckpoints: track.recoveryCheckpoints,
    playerCar: 'blue',
    difficulty: 'normal',
    laps: 1,
  })
  return Boolean(race.timingGates?.length)
}

export function validateTrack(track: Track, totalLength: number, path?: RoadPath): TrackValidationResult {
  return validateWithMinimumLength(track, totalLength, EDITOR_LIMITS.minimumTrackLength, path)
}

/** An editor sprint may be shorter while retaining all layout, structure and timing checks. */
export function validateEditorTestDrive(track: Track, path: RoadPath): TrackValidationResult {
  const minimumLength = normalizeRouteKind(track.routeKind) === 'point-to-point'
    ? MINIMUM_EDITOR_SPRINT_LENGTH : EDITOR_LIMITS.minimumTrackLength
  return validateWithMinimumLength(track, path.totalLength, minimumLength, path)
}

function validateWithMinimumLength(track: Track, totalLength: number, minimumLength: number, path?: RoadPath): TrackValidationResult {
  if (trackDataIssue(track)) return { ready: false, code: 'invalid-data', message: 'Track data is invalid' }
  if (track.drift) {
    const message = driftRoadIssue(track, track.drift)
    return message ? { ready: false, code: 'invalid-data', message } : { ready: true, code: 'ready', message: 'Track ready' }
  }
  const layoutError = validateTrackLayout(track)
  if (layoutError) return layoutError

  if (totalLength < minimumLength) {
    return {
      ready: false,
      code: 'too-short',
      message: TOO_SHORT,
    }
  }

  const routeKind = normalizeRouteKind(track.routeKind)
  const compiledPath = path ?? geometry.get(track).path
  const jumpError = jumpValidationMessage(track, compiledPath)
  if (jumpError) return { ready: false, code: 'invalid-jump', message: jumpError }
  const splitError = roadSplitValidationMessage(track, compiledPath)
  if (splitError) return { ready: false, code: 'invalid-split', message: splitError }

  if (!hasUsableCheckpoint(track, compiledPath, routeKind)) {
    return { ready: false, code: 'missing-checkpoints', message: MISSING_CHECKPOINTS }
  }

  return { ready: true, code: 'ready', message: 'Track ready' }
}

function trackIsTooShort(totalLength: number): boolean {
  return totalLength < EDITOR_LIMITS.minimumTrackLength
}

function trackLayoutIssue(track: Track, layout: TrackValidationResult): TrackIssue {
  const last = track.points.at(-1)
  const message = layout.code === 'invalid-data' ? 'Move the finish away from the start' : layout.message
  if (!last || (layout.code !== 'open-loop' && layout.code !== 'invalid-data')) return { message }
  return {
    message,
    position: { x: last.x, y: last.y },
    sectionId: trackPointSectionId(last, track.points.length - 1),
  }
}

function uniqueTrackIssues(issues: readonly TrackIssue[]): readonly TrackIssue[] {
  const seen = new Set<string>()
  return issues.filter(issue => {
    const key = JSON.stringify([issue.message, issue.sectionId, issue.position?.x, issue.position?.y])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Collect current, actionable blockers from the compiled editor route. */
export function trackIssues(track: Track, path: RoadPath): readonly TrackIssue[] {
  const dataIssue = trackDataIssue(track)
  if (dataIssue) return [dataIssue]
  if (track.drift) {
    const message = driftRoadIssue(track, track.drift)
    return message ? [{ message }] : []
  }
  const layout = validateTrackLayout(track)
  const issues: TrackIssue[] = layout ? [trackLayoutIssue(track, layout)] : []
  if (layout && layout.code !== 'open-loop') return issues
  if (trackIsTooShort(path.totalLength)) issues.push({ message: 'Extend the road to make it race ready' })
  issues.push(...jumpValidationIssues(track, path), ...roadSplitValidationIssues(track, path))
  if (!hasUsableCheckpoint(track, path, normalizeRouteKind(track.routeKind))) {
    issues.push({ message: MISSING_CHECKPOINTS })
  }
  return uniqueTrackIssues(issues)
}
