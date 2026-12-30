import type { RaceStep } from '@/domain/race/raceEngine'
import type { Preferences } from '@/application/ports/storage'
import { normalizeRouteKind, type Track, type Vector2 } from '@/domain/model'
import type { RaceState } from '@/domain/race/raceState'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import { missedGateRecoveryTarget } from '@/domain/race/recoveryCheckpoints'
import { tangentAt, type RoadPath } from '@/domain/track/pathBuilder'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { MINIMUM_EDITOR_SPRINT_LENGTH, validateEditorTestDrive } from '@/domain/track/trackValidation'
import { isSafeRoadRecoverySample } from '@/domain/track/waterExposure'
import type { RaceSetup } from './raceSessionTypes'

type TestDrivePreparation =
  | { readonly error: string }
  | { readonly track: Track; readonly setup: RaceSetup }

const NO_SAFE_CHECKPOINT = 'Add a safe stretch of road for a test drive checkpoint.'
const MIDPOINT_FRACTION = 0.5

export interface EditorTestDriveSpawn extends Vector2 {
  readonly index: number
  readonly angle: number
}

function insideSplit(path: RoadPath, index: number): boolean {
  return path.splits?.some(split => index >= split.entryIndex && index <= split.exitIndex) ?? false
}

export function safeSpawn(path: RoadPath, index: number, reversed: boolean, minimumRemaining = MINIMUM_EDITOR_SPRINT_LENGTH): EditorTestDriveSpawn | null {
  if (!Number.isInteger(index)) return null
  const sample = path.points[index]
  if (!sample || !isSafeRoadRecoverySample(path, index)) return null
  if (path.closed && insideSplit(path, index)) return null
  if (!path.closed && path.totalLength - sample.distance < minimumRemaining) return null
  const tangent = tangentAt(path, index)
  const direction = path.closed && reversed ? -1 : 1
  return { x: sample.x, y: sample.y, index, angle: Math.atan2(tangent.y * direction, tangent.x * direction) }
}

/** The editor marker and race player share the same road center and heading. */
export function editorTestDriveSpawn(geometry: TrackGeometry, index: number): EditorTestDriveSpawn | null {
  return safeSpawn(geometry.path, index, geometry.start.reversed)
}

function sprintGateSupportsStart(path: RoadPath, gate: number, startIndex: number): boolean {
  if (gate <= startIndex) return false
  if (startIndex === 0) return true
  // Short sprints use the same missed-gate approach as a full route.
  const target = missedGateRecoveryTarget({
    path, routeKind: 'point-to-point', startPathIndex: 0, reversed: false, timingGates: [gate],
  }, 1)
  return target !== undefined && target.index >= startIndex
}

function temporaryCheckpoint(path: RoadPath, startIndex: number): number | undefined {
  const samples = path.points.length - (path.closed ? 0 : 1)
  const first = path.closed ? 0 : startIndex + 1
  const usable = (index: number) => index !== startIndex && !insideSplit(path, index) && isSafeRoadRecoverySample(path, index) &&
    (path.closed || sprintGateSupportsStart(path, index, startIndex))
  const midpoint = Math.floor((samples + first) * MIDPOINT_FRACTION)
  for (let after = midpoint, before = midpoint - 1; after < samples || before >= first; after++, before--) {
    if (after < samples && usable(after)) return after / samples
    if (before >= first && usable(before)) return before / samples
  }
  return undefined
}

function circuitStartRatio(path: RoadPath, index: number): number {
  const sample = path.points[index]
  const previous = path.points[index - 1]
  // Race geometry resolves the first sample at or after the ratio's distance.
  return previous && sample ? ((previous.distance + sample.distance) * MIDPOINT_FRACTION) / path.totalLength : 0
}

function needsCheckpoint(track: Track, path: RoadPath, startIndex: number): boolean {
  return !path.closed && !resolveRecoveryCheckpoints(path, track.recoveryCheckpoints)
    .some(index => sprintGateSupportsStart(path, index, startIndex))
}

/** Compile a playable route without changing the authored draft or its checkpoints. */
export function prepareEditorTestDrive(
  draft: Track,
  preferences: Pick<Preferences, 'car' | 'difficulty' | 'playerBuilds'>,
  geometry: TrackGeometryService,
  startIndex?: number,
): TestDrivePreparation {
  const authored = geometry.get(draft)
  let track: Track = normalizeRouteKind(draft.routeKind) === 'circuit' && !authored.path.closed
    ? { ...draft, routeKind: 'point-to-point', start: { ratio: 0, reversed: false } }
    : draft
  const compiled = track === draft ? authored : geometry.get(track)
  if (startIndex !== undefined && !editorTestDriveSpawn(compiled, startIndex)) {
    return { error: 'Choose a safe stretch of road with room to drive.' }
  }
  if (startIndex !== undefined && compiled.path.closed) {
    track = { ...track, start: { ratio: circuitStartRatio(compiled.path, startIndex), reversed: compiled.start.reversed } }
  }

  const checkpointed = prepareCheckpoints(track, compiled, startIndex)
  if ('error' in checkpointed) return checkpointed

  const { car, difficulty } = preferences
  const playerTuning = playerTuningForBuild(car, preferences.playerBuilds?.[car])
  return { track: checkpointed, setup: { car, difficulty, laps: 1, lighting: track.lighting, mode: 'time-trial', editorTestDrive: true,
    ...(startIndex !== undefined ? { editorTestDriveStartIndex: startIndex } : {}),
    ...(playerTuning ? { playerTuning } : {}) } }
}

function prepareCheckpoints(track: Track, compiled: TrackGeometry, selectedStart: number | undefined): Track | { readonly error: string } {
  const validation = validateEditorTestDrive(track, compiled.path)
  if (!validation.ready && validation.code !== 'missing-checkpoints') return { error: validation.message }
  const startIndex = selectedStart ?? compiled.start.pathIndex
  if (validation.ready && !needsCheckpoint(track, compiled.path, startIndex)) return track
  const checkpoint = temporaryCheckpoint(compiled.path, startIndex)
  if (checkpoint === undefined) return { error: NO_SAFE_CHECKPOINT }
  const candidate = { ...track, recoveryCheckpoints: [...(track.recoveryCheckpoints ?? []), checkpoint] }
  const revalidated = validateEditorTestDrive(candidate, compiled.path)
  if (!revalidated.ready) return { error: revalidated.message }
  return needsCheckpoint(candidate, compiled.path, startIndex)
    ? { error: NO_SAFE_CHECKPOINT } : candidate
}

/** Apply the chosen position before countdown without changing the road or physics rules. */
export function placeEditorTestDrivePlayer(state: RaceState, setup: RaceSetup): RaceState {
  if (setup.editorTestDrive && setup.driftTrial) return setup.driftTrial.initialize(state)
  const index = setup.editorTestDriveStartIndex
  if (!setup.editorTestDrive || index === undefined) return state
  const placed = placePracticePlayer(state, index)
  const { path } = state
  // On open drafts ignore gates behind the chosen start.
  return path.closed ? placed : { ...placed, timingGates: (state.timingGates ?? []).filter(gate => sprintGateSupportsStart(path, gate, index)) }
}

export function placePracticePlayer(state: RaceState, index: number, nextSector?: number): RaceState {
  const { path } = state
  const sample = path.points[index]
  const spawn = safeSpawn(path, index, state.reversed, nextSector ? 0 : MINIMUM_EDITOR_SPRINT_LENGTH)
  const player = state.vehicles.find(vehicle => vehicle.player)
  if (!sample || !spawn || !player) throw new Error('Editor test drive start position is unavailable.')
  const surface = path.roadSurface.at(index, spawn)
  const placed = { ...player, nextSector: nextSector ?? player.nextSector, x: spawn.x, y: spawn.y, angle: spawn.angle, pathIndex: index, pathDistance: sample.distance,
    lane: 0, gridApproach: false, lastRoadContactIndex: index, recoveryCheckpoint: index, z: surface.height,
    structureRunId: surface.structureRunId, currentSurface: sample.surface }
  // Open route recovery compares absolute sample indices, so its startPathIndex stays at zero.
  return { ...state, vehicles: [placed], cameraHints: { ...state.cameraHints, target: { x: spawn.x, y: spawn.y }, roadAngle: spawn.angle } }
}

/** Bind a single step for the whole run. The shared frame loop never polls the game type. */
export function previewStep(setup: RaceSetup, ordinary: RaceStep): RaceStep {
  if (setup.editorTestDrive && setup.driftTrial) return setup.driftTrial.step
  if (!setup.editorTestDrive || !setup.playground) return ordinary
  setup.playground.reset()
  return setup.playground.step
}
