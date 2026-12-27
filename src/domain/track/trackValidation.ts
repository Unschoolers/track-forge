import { isTreeSeason } from '@/domain/track/treeSeason'
import { normalizeSceneryTransform, type SceneryTransform } from '@/domain/track/sceneryTransform'
import { TRACK_CLOSE_DISTANCE } from '@/domain/config'
import {
  normalizeRouteKind,
  isLightingMode,
  isSurfaceId,
  type RouteKind,
  type Track,
  type Vector2,
} from '@/domain/model'
import { jumpValidationMessage } from '@/domain/track/jumpValidation'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import { MAX_ROAD_CONTROL_LENGTH, roadControlLength } from '@/domain/track/roadLength'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { roadSplitValidationMessage } from './roadSplits'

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

function isFiniteVector(value: Vector2): boolean {
  return Number.isFinite(value.x) && Number.isFinite(value.y)
}

function validSceneryPlacement(value: Vector2 & SceneryTransform): boolean {
  return isFiniteVector(value) && normalizeSceneryTransform(value) !== undefined
}

function validTrackData(track: Track): boolean {
  return track.name.trim().length > 0 && isLightingMode(track.lighting) &&
    track.points.every(point => isFiniteVector(point) && isSurfaceId(point.surface)) &&
    track.trees.every(tree => validSceneryPlacement(tree) && (tree.season === undefined || isTreeSeason(tree.season))) &&
    (track.scenery ?? []).every(validSceneryPlacement)
}

/** Validate authored controls before expanding them into sampled road geometry. */
function validateTrackLayout(track: Track): TrackValidationResult | undefined {
  if (!validTrackData(track)) {
    return {
      ready: false,
      code: 'invalid-data',
      message: 'Track data is invalid',
    }
  }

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
  if (
    !pointToPoint && (first === undefined ||
    last === undefined ||
    Math.hypot(first.x - last.x, first.y - last.y) >= TRACK_CLOSE_DISTANCE)
  ) {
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
  const layoutError = validateTrackLayout(track)
  if (layoutError) return layoutError

  if (totalLength < EDITOR_LIMITS.minimumTrackLength) {
    return {
      ready: false,
      code: 'too-short',
      message: 'Track is too short',
    }
  }

  const routeKind = normalizeRouteKind(track.routeKind)
  const compiledPath = path ?? geometry.get(track).path
  const jumpError = jumpValidationMessage(track, compiledPath)
  if (jumpError) return { ready: false, code: 'invalid-jump', message: jumpError }
  const splitError = roadSplitValidationMessage(track, compiledPath)
  if (splitError) return { ready: false, code: 'invalid-split', message: splitError }

  if (!hasUsableCheckpoint(track, compiledPath, routeKind)) {
    return { ready: false, code: 'missing-checkpoints', message: 'Incomplete track · Add a checkpoint in the editor' }
  }

  return { ready: true, code: 'ready', message: 'Track ready' }
}
