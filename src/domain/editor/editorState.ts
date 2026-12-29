import { isTreeSeason, type TreeSeason } from '@/domain/track/treeSeason'
import { normalizeAuthoredSceneryTransform, type ScenerySelection, type SceneryTransform } from '@/domain/track/sceneryTransform'
import { DEFAULT_TRACK_ENVIRONMENT_ID, MAX_SCENERY_PROPS, isSceneryPosition, sceneryKindBelongsToEnvironment } from '@/domain/track/trackEnvironment'
import type { SceneryProp, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { normalizeRouteKind, type RouteKind, type Track } from '@/domain/model'
import type {
  Anchor,
  CurveMode,
  RoadSplit,
  RoadStructure,
  SurfaceId,
  TerrainBrushKind,
  TerrainMap,
  TrackPoint,
  TrackStart,
  Tree,
  Vector2,
} from '@/domain/model'
import {
  allEditorRoadControls,
  circuitWithinSnapRange,
  editorExpansionCenter,
  expandAroundBoundsCenter,
  finalizeDrawGesture,
  normalizeClosedLoop,
  planTerrainExpansionAroundBoundsCenter,
} from '@/domain/editor/editorGeometry'
import type { TrackRepair } from '@/domain/track/trackDiagnostics'
import type { RoadDecorationBrush } from '@/domain/track/roadDecoration'
import { textureMaterialsForEnvironment, type TexturePaint } from '@/domain/track/texturePaint'
import { activeSceneryZones, activeTexturePaint, type EnvironmentAppearance } from '@/domain/track/environmentAppearance'
import { MAX_ZONE_CELLS, sameZoneCell, type SceneryZones } from '@/domain/track/sceneryZones'
import { normalizeEditorZones } from '@/domain/track/sceneryZonesCodec'
import { MAX_ROAD_CONTROL_LENGTH, recoverableCircuitPointCount, roadControlLength } from '@/domain/track/roadLength'
import { buildRoadPath, trackPointSectionId } from '@/domain/track/pathBuilder'
import { roadSplitValidationMessage } from '@/domain/track/roadSplits'
import { materializeEditorRoadSections, splitSectionsChanged } from '@/domain/editor/editorRoadSplits'
import { planAppearanceExpansion } from '@/domain/editor/appearanceExpansion'
import { AUTO_CHECKPOINT_POINT_INTERVAL, extendAutoRecoveryCheckpoints, resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import { toggleAuthoredCheckpoint, moveAuthoredCheckpoint, relocateSplitCheckpoints } from '@/domain/editor/checkpointEdits'
import {
  EMPTY_TERRAIN,
  paintTerrain,
  planTerrainPaint,
  type TerrainCellCoordinate,
} from '@/domain/terrain/terrainField'
import {
  EXPAND_TERRAIN_BOUNDS_REJECTION,
  EXPAND_TERRAIN_CAPACITY_REJECTION,
  INVALID_ZONES_REJECTION,
  INVALID_SCENERY_POSITION_REJECTION,
  ROAD_LENGTH_REJECTION,
  SCENERY_CAPACITY_REJECTION,
  TERRAIN_CAPACITY_REJECTION,
  TERRAIN_COORDINATE_BOUNDS_REJECTION,
  ZONE_CAPACITY_REJECTION,
  treePlacementRejection,
  type EditorCommandRejection,
} from '@/domain/editor/editorConstraints'

export interface EditorSnapshot {
  readonly routeKind: RouteKind
  readonly recoveryCheckpoints: readonly number[]
  readonly autoCheckpoints: boolean
  readonly environmentId: TrackEnvironmentId
  readonly scenery: readonly SceneryProp[]
  readonly points: readonly TrackPoint[]
  readonly splits: readonly RoadSplit[]
  readonly trees: readonly Tree[]
  readonly start?: TrackStart
  readonly terrain: TerrainMap
  readonly texturePaint: TexturePaint
  readonly sceneryZones: SceneryZones
  readonly cityscapeAppearance?: EnvironmentAppearance
  readonly kidsRoomAppearance?: EnvironmentAppearance
}

export interface EditorState extends EditorSnapshot {
  readonly history: readonly EditorSnapshot[]
  readonly future: readonly EditorSnapshot[]
  readonly gestureStart: EditorSnapshot | null
  readonly gestureChanged: boolean
}

export type EditorCommand =
  | { readonly type: 'set-route-kind'; readonly routeKind: RouteKind }
  | { readonly type: 'toggle-recovery-checkpoint'; readonly ratio: number }
  | { readonly type: 'move-recovery-checkpoint'; readonly from: number; readonly to: number }
  | { readonly type: 'begin-gesture' }
  | { readonly type: 'add-point'; readonly point: TrackPoint }
  | { readonly type: 'add-split'; readonly split: RoadSplit }
  | { readonly type: 'remove-split'; readonly id: string }
  | { readonly type: 'move-split-anchor'; readonly id: string; readonly end: 'entry' | 'exit'; readonly anchor: Anchor }
  | { readonly type: 'move-split-point'; readonly id: string; readonly index: number; readonly point: Vector2 }
  | {
      readonly type: 'move-point'
      readonly index: number
      readonly point: Vector2
    }
  | {
      readonly type: 'paint-point'
      readonly index: number
      readonly surface: SurfaceId
    }
  | {
      readonly type: 'paint-section-structure'
      readonly index: number
      readonly structure: RoadStructure
    }
  | {
      readonly type: 'paint-section-decoration'
      readonly indices: readonly number[]
      readonly decoration: RoadDecorationBrush
    }
  | {
      readonly type: 'paint-terrain'
      readonly cells: readonly TerrainCellCoordinate[]
      readonly kind: TerrainBrushKind
    }
  | { readonly type: 'set-texture-paint'; readonly paint: TexturePaint }
  | { readonly type: 'set-scenery-zones'; readonly zones: SceneryZones }
  | { readonly type: 'erase-point'; readonly index: number }
  | {
      readonly type: 'set-point-curve'
      readonly index: number
      readonly curve: CurveMode
    }
  | {
      readonly type: 'set-point-tension'
      readonly index: number
      readonly tension: number
    }
  | {
      readonly type: 'insert-point'
      readonly index: number
      readonly point: TrackPoint
    }
  | { readonly type: 'set-environment'; readonly environmentId: TrackEnvironmentId }
  | { readonly type: 'transform-scenery'; readonly target: ScenerySelection; readonly transform: SceneryTransform }
  | { readonly type: 'add-scenery-prop'; readonly prop: SceneryProp }
  | { readonly type: 'move-scenery-prop'; readonly index: number; readonly position: Vector2 }
  | { readonly type: 'erase-scenery-prop'; readonly index: number }
  | { readonly type: 'move-tree'; readonly index: number; readonly position: Vector2 }
  | { readonly type: 'add-tree'; readonly tree: Tree }
  | { readonly type: 'set-tree-season'; readonly index: number; readonly season: TreeSeason }
  | { readonly type: 'erase-tree'; readonly index: number }
  | {
      readonly type: 'set-crossing-sections'
      readonly firstSegment: number
      readonly secondSegment: number
      readonly upperSegment: number | null
    }
  | {
      readonly type: 'set-track-start'
      readonly ratio: number
    }
  | { readonly type: 'reverse-track-direction' }
  | { readonly type: 'apply-track-repair'; readonly repair: TrackRepair }
  | { readonly type: 'clear' }
  | {
      readonly type: 'finalize-draw'
      readonly startIndex: number
      readonly zoom: number
    }
  | { readonly type: 'normalize-loop' }
  | { readonly type: 'expand'; readonly factor: 2 }
  | { readonly type: 'end-gesture' }
  | { readonly type: 'cancel-gesture' }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }

export interface EditorCommandResult {
  readonly state: EditorState
  readonly rejection: EditorCommandRejection | null
}

function editorAppearanceLayers(source: Pick<Track, 'cityscapeAppearance' | 'kidsRoomAppearance'>): Pick<EditorSnapshot, 'cityscapeAppearance' | 'kidsRoomAppearance'> {
  return {
    ...(source.cityscapeAppearance ? { cityscapeAppearance: source.cityscapeAppearance } : {}),
    ...(source.kidsRoomAppearance ? { kidsRoomAppearance: source.kidsRoomAppearance } : {}),
  }
}

function appearancePatch(state: EditorState, patch: EnvironmentAppearance): Partial<EditorSnapshot> {
  if (state.environmentId === 'cityscape') return { cityscapeAppearance: { ...state.cityscapeAppearance, ...patch } }
  if (state.environmentId === 'kids-room') return { kidsRoomAppearance: { ...state.kidsRoomAppearance, ...patch } }
  return patch
}

export function createEditorState(
  points: readonly TrackPoint[] = [],
  trees: readonly Tree[] = [],
  start: TrackStart = { ratio: 0, reversed: false },
  terrain: TerrainMap = EMPTY_TERRAIN,
  appearance: Pick<Track, 'environmentId' | 'scenery' | 'routeKind' | 'recoveryCheckpoints' | 'autoCheckpoints' | 'splits' | 'texturePaint' | 'sceneryZones' | 'cityscapeAppearance' | 'kidsRoomAppearance'> = {},
): EditorState {
  return {
    routeKind: normalizeRouteKind(appearance.routeKind),
    recoveryCheckpoints: appearance.recoveryCheckpoints ?? [],
    autoCheckpoints: appearance.autoCheckpoints === true,
    environmentId: appearance.environmentId ?? DEFAULT_TRACK_ENVIRONMENT_ID,
    scenery: appearance.scenery ?? [],
    points: [...points],
    splits: appearance.splits ?? [],
    trees: [...trees],
    start,
    terrain,
    texturePaint: appearance.texturePaint ?? [],
    sceneryZones: appearance.sceneryZones ?? [],
    ...editorAppearanceLayers(appearance),
    history: [],
    future: [],
    gestureStart: null,
    gestureChanged: false,
  }
}

function snapshot(state: EditorState): EditorSnapshot {
  return {
    routeKind: state.routeKind,
    recoveryCheckpoints: state.recoveryCheckpoints,
    autoCheckpoints: state.autoCheckpoints,
    environmentId: state.environmentId,
    scenery: state.scenery,
    points: state.points,
    splits: state.splits,
    trees: state.trees,
    ...(state.start ? { start: state.start } : {}),
    terrain: state.terrain,
    texturePaint: state.texturePaint,
    sceneryZones: state.sceneryZones,
    ...editorAppearanceLayers(state),
  }
}

function updateSectionStructures(
  points: readonly TrackPoint[],
  structure: RoadStructure,
  includes: (point: TrackPoint, index: number) => boolean,
  materializeSurface = false,
): readonly TrackPoint[] {
  let changed = false
  const updated = points.map((point, index) => {
    const unchanged =
      point.structure === structure ||
      (!materializeSurface &&
        point.structure === undefined &&
        structure === 'surface')
    if (!includes(point, index) || unchanged) {
      return point
    }
    changed = true
    return { ...point, structure }
  })
  return changed ? updated : points
}

const OPPOSITE_START = 0.5

// The minimum circuit can close one point before the regular checkpoint interval.
function shortLoopCheckpoint(state: EditorState, points: readonly TrackPoint[]): readonly number[] {
  if (state.routeKind !== 'circuit' || !circuitWithinSnapRange(points)) return state.recoveryCheckpoints
  const path = buildRoadPath(normalizeClosedLoop(points), state.terrain)
  const candidate = [((state.start?.ratio ?? 0) + OPPOSITE_START) % 1]
  return resolveRecoveryCheckpoints(path, candidate).length ? candidate : state.recoveryCheckpoints
}

/** Sparse swipes can cross the first automatic marker only when spacing is normalized. */
function firstStrokeCheckpoint(state: EditorState, points: readonly TrackPoint[]): readonly number[] {
  const interval = AUTO_CHECKPOINT_POINT_INTERVAL
  if (!state.autoCheckpoints || state.recoveryCheckpoints.length || state.points.length >= interval) return state.recoveryCheckpoints
  if (points.length < interval) return shortLoopCheckpoint(state, points)
  const prefix = points.slice(0, interval)
  const first = extendAutoRecoveryCheckpoints([], prefix, [], state.terrain, state.routeKind)
  if (!first.length || points.length === interval) return first
  return extendAutoRecoveryCheckpoints(prefix, points, first, state.terrain, state.routeKind)
}

export function patchEditorState(
  state: EditorState,
  patch: Partial<EditorSnapshot>,
): EditorState {
  const content: EditorSnapshot = { ...snapshot(state), ...patch }
  if (state.gestureStart) {
    return {
      ...content,
      history: state.history,
      // Keep the redo stack until the gesture is committed. A pinch/cancel
      // restores its starting snapshot without discarding redo history.
      future: state.future,
      gestureStart: state.gestureStart,
      gestureChanged: true,
    }
  }
  return {
    ...content,
    history: [...state.history, snapshot(state)].slice(-50),
    future: [],
    gestureStart: null,
    gestureChanged: false,
  }
}

function validAuthoredSceneryTransform(state: EditorState, command: EditorCommand): boolean {
  switch (command.type) {
    case 'transform-scenery': {
      const { target } = command
      const kind = target.type === 'prop' ? state.scenery[target.index]?.kind : undefined
      return Boolean(normalizeAuthoredSceneryTransform(command.transform, kind))
    }
    case 'add-tree': return Boolean(normalizeAuthoredSceneryTransform(command.tree))
    case 'add-scenery-prop': return Boolean(normalizeAuthoredSceneryTransform(command.prop, command.prop.kind))
    default: return true
  }
}

function sameSceneryTransform(item: SceneryTransform, transform: SceneryTransform): boolean {
  return (item.rotation ?? 0) === (transform.rotation ?? 0) &&
    (item.scale ?? 1) === (transform.scale ?? 1) && item.variant === transform.variant && item.facing === transform.facing
}

function validAuthoredTreeSeason(command: EditorCommand): boolean {
  switch (command.type) {
    case 'set-tree-season': return isTreeSeason(command.season)
    case 'add-tree': return command.tree.season === undefined || isTreeSeason(command.tree.season)
    default: return true
  }
}

function trimClosedCircuit(state: EditorState): EditorState {
  if (roadControlLength(state) <= MAX_ROAD_CONTROL_LENGTH) return state
  const count = recoverableCircuitPointCount(state)
  return count === undefined ? state : patchEditorState(state, { points: state.points.slice(0, count) })
}

function smoothRoadPoint(state: EditorState, repair: { index: number }): EditorState {
  const point = state.points[repair.index]
  if (!point) return state
  const points = [...state.points]
  points[repair.index] = {
    ...point,
    curve: 'smooth',
    tension: 0.35,
  }
  return patchEditorState(state, { points })
}

function validateTreeCommand(state: EditorState, command: EditorCommand): EditorCommandResult | undefined {
  if (command.type !== 'add-tree' && command.type !== 'move-tree') return undefined
  const position = command.type === 'add-tree' ? command.tree : command.position
  if (command.type === 'move-tree' && !isSceneryPosition(position)) return { state, rejection: null }
  const rejection = treePlacementRejection(state.terrain, position)
  return rejection ? { state, rejection } : undefined
}

function validateSceneryPropCommand(state: EditorState, command: EditorCommand): EditorCommandResult | undefined {
  if (command.type !== 'add-scenery-prop' && command.type !== 'move-scenery-prop') return undefined
  const adding = command.type === 'add-scenery-prop'
  const prop = adding ? command.prop : state.scenery[command.index]
  if (!prop || !sceneryKindBelongsToEnvironment(prop.kind, state.environmentId)) return { state, rejection: null }
  const position = adding ? command.prop : command.position
  if (!isSceneryPosition(position)) return { state, rejection: INVALID_SCENERY_POSITION_REJECTION }
  if (adding && state.scenery.length >= MAX_SCENERY_PROPS) return { state, rejection: SCENERY_CAPACITY_REJECTION }
  const rejection = treePlacementRejection(state.terrain, position)
  return rejection ? { state, rejection } : undefined
}

function validateSceneryCommand(state: EditorState, command: EditorCommand): EditorCommandResult | undefined {
  if (!validAuthoredSceneryTransform(state, command)) {
    return { state, rejection: { code: 'invalid-scenery-position', message: 'Invalid scenery rotation, scale, variant or facing.' } }
  }
  if (!validAuthoredTreeSeason(command)) {
    return { state, rejection: { code: 'invalid-scenery-position', message: 'Invalid tree season.' } }
  }
  return validateTreeCommand(state, command) ?? validateSceneryPropCommand(state, command)
}

function applyTerrainPaint(state: EditorState, command: Extract<EditorCommand, { type: 'paint-terrain' }>): EditorCommandResult {
  const plan = planTerrainPaint(state.terrain, command.cells, command.kind)
  if (!plan.ok) {
    return {
      state,
      rejection:
        plan.reason === 'coordinate-bounds'
          ? TERRAIN_COORDINATE_BOUNDS_REJECTION
          : TERRAIN_CAPACITY_REJECTION,
    }
  }
  // Reuse the validated result instead of rescanning the terrain field.
  const next = plan.terrain === state.terrain ? state : patchEditorState(state, { terrain: plan.terrain })
  return validateEditorChange(state, next, command.type)
}

function applyExpansion(state: EditorState, command: Extract<EditorCommand, { type: 'expand' }>): EditorCommandResult {
  const road = allEditorRoadControls(state.points, state.splits)
  const terrain = planTerrainExpansionAroundBoundsCenter(road, state.trees, state.terrain, command.factor, state.scenery)
  const expanded = expandAroundBoundsCenter(state.points, state.trees, command.factor, state.scenery, state.splits)
  if (!expanded.scenery.every(isSceneryPosition)) return { state, rejection: EXPAND_TERRAIN_BOUNDS_REJECTION }
  if (!terrain.ok) {
    return {
      state,
      rejection: terrain.reason === 'coordinate-bounds' ? EXPAND_TERRAIN_BOUNDS_REJECTION : EXPAND_TERRAIN_CAPACITY_REJECTION,
    }
  }
  const center = editorExpansionCenter(road, state.trees, state.scenery)
  const meadow = planAppearanceExpansion(state.texturePaint, state.sceneryZones, center)
  if (!meadow.ok) return { state, rejection: meadow.rejection }
  const layers: Partial<Record<'cityscapeAppearance' | 'kidsRoomAppearance', EnvironmentAppearance>> = {}
  for (const key of ['cityscapeAppearance', 'kidsRoomAppearance'] as const) {
    const layer = state[key]
    if (!layer) continue
    const result = planAppearanceExpansion(layer.texturePaint ?? [], layer.sceneryZones ?? [], center)
    if (!result.ok) return { state, rejection: result.rejection }
    layers[key] = { texturePaint: result.texturePaint, sceneryZones: result.sceneryZones }
  }
  const next = patchEditorState(state, {
    ...expanded,
    terrain: terrain.terrain,
    texturePaint: meadow.texturePaint,
    sceneryZones: meadow.sceneryZones,
    ...layers,
  })
  return validateEditorChange(state, next, command.type)
}

function applySceneryZones(state: EditorState, zones: SceneryZones): EditorCommandResult {
  if (zones.length > MAX_ZONE_CELLS) return { state, rejection: ZONE_CAPACITY_REJECTION }
  const normalized = normalizeEditorZones(zones, state.environmentId)
  if (normalized.length !== zones.length) return { state, rejection: INVALID_ZONES_REJECTION }
  const prior = activeSceneryZones(state)
  const unchanged = prior.length === normalized.length && prior.every((cell, index) => {
    const next = normalized[index]
    return next !== undefined && sameZoneCell(cell, next)
  })
  const patch = appearancePatch(state, { sceneryZones: normalized })
  return { state: unchanged ? state : patchEditorState(state, patch), rejection: null }
}

export function applyEditorCommand(
  state: EditorState,
  command: EditorCommand,
): EditorCommandResult {
  const sceneryResult = validateSceneryCommand(state, command)
  if (sceneryResult) return sceneryResult
  if (command.type === 'paint-terrain') {
    return applyTerrainPaint(state, command)
  }
  if (command.type === 'expand') return applyExpansion(state, command)
  if (command.type === 'set-scenery-zones') return applySceneryZones(state, command.zones)
  return validateEditorChange(state, reduceEditorUnchecked(state, command), command.type)
}

function validateEditorChange(state: EditorState, next: EditorState, kind: EditorCommand['type']): EditorCommandResult {
  if (invalidRoadLength(state, next, kind)) {
    return { state, rejection: ROAD_LENGTH_REJECTION }
  }
  return validateSplitChange(state, next, kind)
}

const uncheckedSplitEdits = new Set<EditorCommand['type']>([
  'undo', 'redo', 'cancel-gesture', 'remove-split', 'paint-section-decoration', 'paint-point',
])

function rejectSplitEdit(state: EditorState, message: string): EditorCommandResult {
  return { state, rejection: { code: 'invalid-split', message } }
}

function needsSplitValidation(previous: EditorState, next: EditorState, kind: EditorCommand['type']): boolean {
  return next.splits.length > 0 && !uncheckedSplitEdits.has(kind) && splitInputsChanged(previous, next)
}

function validateSplitChange(previous: EditorState, next: EditorState, kind: EditorCommand['type']): EditorCommandResult {
  if (!needsSplitValidation(previous, next, kind)) {
    return { state: next, rejection: null }
  }
  const path = buildRoadPath(next.points, next.terrain, undefined, next.routeKind, next.start?.reversed)
  if (next.routeKind === 'circuit' && !path.closed) {
    return rejectSplitEdit(previous, 'Keep the circuit closed while it has a split.')
  }
  const changed = changedAnchorSections(previous, next, path)
  if (changed) return rejectSplitEdit(previous, changed)
  const added = kind === 'add-split' ? next.splits.at(-1) : undefined
  const checkpoints = added ? relocateSplitCheckpoints(previous, path, added) : next.recoveryCheckpoints
  if (!checkpoints) return rejectSplitEdit(previous, 'Leave room for the checkpoints after the split rejoins the road.')
  const candidate = checkpoints === next.recoveryCheckpoints ? next : { ...next, recoveryCheckpoints: checkpoints }
  const message = roadSplitValidationMessage(candidate, path)
  return message ? rejectSplitEdit(previous, message) : { state: candidate, rejection: null }
}

function splitInputsChanged(previous: EditorState, next: EditorState): boolean {
  return next.points !== previous.points || next.routeKind !== previous.routeKind || next.terrain !== previous.terrain ||
    next.start !== previous.start || next.recoveryCheckpoints !== previous.recoveryCheckpoints || next.splits !== previous.splits
}

function changedAnchorSections(previous: EditorState, next: EditorState, path: ReturnType<typeof buildRoadPath>): string | undefined {
  if (!previous.splits.length || (previous.points === next.points && previous.routeKind === next.routeKind)) return undefined
  const before = buildRoadPath(previous.points, previous.terrain, undefined, previous.routeKind, previous.start?.reversed)
  if (splitSectionsChanged(before, previous.points, path, next.points, previous.splits)) {
    return 'This edit would break a split junction. Remove the split first.'
  }
}

function assignRoadSectionIds(state: EditorState, points: readonly TrackPoint[]): readonly TrackPoint[] {
  return state.splits.length ? materializeEditorRoadSections(points) : points
}

function invalidRoadLength(previous: EditorState, next: EditorState, kind: EditorCommand['type']): boolean {
  if (next.points === previous.points && next.routeKind === previous.routeKind) return false
  // Cosmetic paint preserves geometry. History may restore legacy geometry after repair.
  if (kind === 'paint-section-decoration' || kind === 'undo' || kind === 'redo' || kind === 'cancel-gesture') return false
  const length = roadControlLength(next)
  return !Number.isFinite(length) || (length > MAX_ROAD_CONTROL_LENGTH && length > roadControlLength(previous))
}

export function reduceEditor(
  state: EditorState,
  command: EditorCommand,
): EditorState {
  return applyEditorCommand(state, command).state
}

type UncheckedCommandType = Exclude<EditorCommand['type'], 'expand' | 'set-scenery-zones'>
type CommandsByType = { [Kind in UncheckedCommandType]: Extract<EditorCommand, { type: Kind }> }
type EditorCommandHandlers = {
  [Kind in UncheckedCommandType]: (state: EditorState, command: CommandsByType[Kind]) => EditorState
}

const editorCommandHandlers: EditorCommandHandlers = {
  'set-route-kind'(state, command) {
    return state.routeKind === command.routeKind ? state : patchEditorState(state, { routeKind: command.routeKind })
  },
  'toggle-recovery-checkpoint'(state, command) {
    const updated = toggleAuthoredCheckpoint(state.recoveryCheckpoints, command.ratio)
    return updated ? patchEditorState(state, { recoveryCheckpoints: updated }) : state
  },
  'move-recovery-checkpoint'(state, command) {
    const updated = moveAuthoredCheckpoint(state.recoveryCheckpoints, command.from, command.to)
    return updated ? patchEditorState(state, { recoveryCheckpoints: updated }) : state
  },
  'begin-gesture'(state) {
    return state.gestureStart
      ? state
      : {
          ...state,
          gestureStart: snapshot(state),
          gestureChanged: false,
        }
  },
  'add-point'(state, command) {
    const points = assignRoadSectionIds(state, [...state.points, command.point])
    return patchEditorState(state, {
      points,
      ...(state.autoCheckpoints ? {
        recoveryCheckpoints: extendAutoRecoveryCheckpoints(
          state.points, points, state.recoveryCheckpoints, state.terrain, state.routeKind,
        ),
      } : {}),
    })
  },
  'add-split'(state, command) {
    return patchEditorState(state, {
      points: materializeEditorRoadSections(state.points),
      splits: [...state.splits, command.split],
    })
  },
  'remove-split'(state, command) {
    const splits = state.splits.filter(split => split.id !== command.id)
    return splits.length === state.splits.length ? state : patchEditorState(state, { splits })
  },
  'move-split-anchor'(state, command) {
    const split = state.splits.find(split => split.id === command.id)
    if (!split) return state
    const prior = split[command.end]
    if (prior.fraction === command.anchor.fraction && prior.sectionId === command.anchor.sectionId) return state
    const changed = { ...split, [command.end]: command.anchor }
    return patchEditorState(state, { splits: state.splits.map(record => record === split ? changed : record) })
  },
  'move-split-point'(state, command) {
    const split = state.splits.find(split => split.id === command.id)
    const prior = split?.interior[command.index]
    if (!split || !prior || (prior.x === command.point.x && prior.y === command.point.y)) return state
    const interior = [...split.interior]
    interior[command.index] = { ...prior, ...command.point }
    return patchEditorState(state, { splits: state.splits.map(record => record === split ? { ...record, interior } : record) })
  },
  'move-point'(state, command) {
    const current = state.points[command.index]
    if (!current) return state
    const points = [...state.points]
    points[command.index] = { ...current, ...command.point }
    return patchEditorState(state, { points })
  },
  'paint-point'(state, command) {
    const current = state.points[command.index]
    if (!current) return state
    const points = [...state.points]
    points[command.index] = { ...current, surface: command.surface }
    return patchEditorState(state, { points })
  },
  'paint-section-structure'(state, command) {
    const points = updateSectionStructures(
      state.points,
      command.structure,
      (_, index) => index === command.index,
    )
    return points === state.points
      ? state
      : patchEditorState(state, { points })
  },
  'paint-section-decoration'(state, command) {
    const decoration = command.decoration === 'erase' ? undefined : command.decoration
    let points: TrackPoint[] | undefined
    for (const index of command.indices) {
      const point = state.points[index]
      if (!point || !state.points[index + 1] || point.decoration === decoration) continue
      if (decoration !== undefined && (point.structure ?? 'surface') !== 'surface') continue
      const updated = { ...point }
      if (decoration === undefined) delete updated.decoration
      else updated.decoration = decoration
      points ??= [...state.points]
      points[index] = updated
    }
    return points ? patchEditorState(state, { points }) : state
  },
  'paint-terrain'(state, command) {
    const terrain = paintTerrain(state.terrain, command.cells, command.kind)
    return terrain === state.terrain ? state : patchEditorState(state, { terrain })
  },
  'set-texture-paint'(state, { paint }) {
    if (!textureMaterialsForEnvironment(state.environmentId).length) return state
    const prior = activeTexturePaint(state)
    const unchanged = paint.length === prior.length && paint.every(({ x, y, data }, index) => {
      const chunk = prior[index]
      return chunk !== undefined && chunk.x === x && chunk.y === y && chunk.data === data
    })
    const patch = appearancePatch(state, { texturePaint: paint })
    return unchanged ? state : patchEditorState(state, patch)
  },
  'erase-point'(state, command) {
    return state.points[command.index]
      ? patchEditorState(state, {
          points: state.points.filter((_, index) => index !== command.index),
        })
      : state
  },
  'set-point-curve'(state, command) {
    const current = state.points[command.index]
    if (!current) return state
    const points = [...state.points]
    points[command.index] = { ...current, curve: command.curve }
    return patchEditorState(state, { points })
  },
  'set-point-tension'(state, command) {
    const current = state.points[command.index]
    if (!current || !Number.isFinite(command.tension)) return state
    const points = [...state.points]
    points[command.index] = {
      ...current,
      tension: Math.max(0, Math.min(1, command.tension)),
    }
    return patchEditorState(state, { points })
  },
  'insert-point'(state, command) {
    const index = Math.max(0, Math.min(state.points.length, command.index))
    return patchEditorState(state, {
      points: assignRoadSectionIds(state, [
        ...state.points.slice(0, index),
        command.point,
        ...state.points.slice(index),
      ]),
    })
  },
  'set-environment'(state, command) {
    return state.environmentId === command.environmentId ? state : patchEditorState(state, { environmentId: command.environmentId })
  },
  'transform-scenery'(state, command) {
    const { target } = command
    const prop = target.type === 'prop' ? state.scenery[target.index] : undefined
    const transform = normalizeAuthoredSceneryTransform(command.transform, prop?.kind)
    const item = target.type === 'tree' ? state.trees[target.index] : prop
    if (!item || !transform || sameSceneryTransform(item, transform)) return state
    if (target.type === 'tree') {
      const trees = state.trees.map((tree, index) => index === target.index ? { x: tree.x, y: tree.y, ...transform, ...(tree.season ? { season: tree.season } : {}) } : tree)
      return patchEditorState(state, { trees })
    }
    if (!prop || !sceneryKindBelongsToEnvironment(prop.kind, state.environmentId)) return state
    const scenery = state.scenery.map((entry, index) => index === target.index ? { kind: entry.kind, x: entry.x, y: entry.y, ...transform } : entry)
    return patchEditorState(state, { scenery })
  },
  'add-scenery-prop'(state, command) {
    return patchEditorState(state, { scenery: [...state.scenery, command.prop] })
  },
  'move-scenery-prop'(state, command) {
    const prop = state.scenery[command.index]
    if (!prop || (prop.x === command.position.x && prop.y === command.position.y)) return state
    const scenery = [...state.scenery]
    scenery[command.index] = { ...prop, x: command.position.x, y: command.position.y }
    return patchEditorState(state, { scenery })
  },
  'erase-scenery-prop'(state, command) {
    const prop = state.scenery[command.index]
    return prop && sceneryKindBelongsToEnvironment(prop.kind, state.environmentId)
      ? patchEditorState(state, { scenery: state.scenery.filter((_, index) => index !== command.index) }) : state
  },
  'move-tree'(state, command) {
    const tree = state.trees[command.index]
    if (!tree || (tree.x === command.position.x && tree.y === command.position.y)) return state
    const trees = [...state.trees]
    trees[command.index] = { ...tree, x: command.position.x, y: command.position.y }
    return patchEditorState(state, { trees })
  },
  'set-tree-season'(state, command) {
    const tree = state.trees[command.index]
    if (!tree || !isTreeSeason(command.season) || (tree.season ?? 'summer') === command.season) return state
    const rest = { x: tree.x, y: tree.y, ...normalizeAuthoredSceneryTransform(tree) }
    return patchEditorState(state, { trees: state.trees.map((entry, index) =>
      index === command.index ? { ...rest, ...(command.season !== 'summer' ? { season: command.season } : {}) } : entry) })
  },
  'add-tree'(state, command) {
    return patchEditorState(state, {
      trees: [...state.trees, command.tree],
    })
  },
  'erase-tree'(state, command) {
    return state.trees[command.index]
      ? patchEditorState(state, {
          trees: state.trees.filter((_, index) => index !== command.index),
        })
      : state
  },
  'set-crossing-sections'(state, command) {
    const firstSegment = Math.min(
      command.firstSegment,
      command.secondSegment,
    )
    const secondSegment = Math.max(
      command.firstSegment,
      command.secondSegment,
    )
    if (
      firstSegment < 0 ||
      firstSegment === secondSegment ||
      !state.points[firstSegment] ||
      !state.points[secondSegment] ||
      (command.upperSegment !== null &&
        command.upperSegment !== firstSegment &&
        command.upperSegment !== secondSegment)
    ) {
      return state
    }
    let points = updateSectionStructures(
      state.points,
      'surface',
      (_, index) => index === firstSegment || index === secondSegment,
      true,
    )
    if (command.upperSegment !== null) {
      points = updateSectionStructures(
        points,
        'overpass',
        (_, index) => index === command.upperSegment,
      )
    }
    return points === state.points
      ? state
      : patchEditorState(state, { points })
  },
  'set-track-start'(state, command) {
    return state.routeKind === 'circuit' && Number.isFinite(command.ratio)
      ? patchEditorState(state, {
          start: {
            ratio: Math.max(0, Math.min(0.999_999, command.ratio)),
            reversed: state.start?.reversed ?? false,
          },
        })
      : state
  },
  'reverse-track-direction'(state) {
    if (state.routeKind !== 'circuit') return state
    return patchEditorState(state, {
      start: {
        ratio: state.start?.ratio ?? 0,
        reversed: !(state.start?.reversed ?? false),
      },
    })
  },
  'apply-track-repair'(state, command) {
    const repair = command.repair
    if (repair.type === 'remove-road-after-closed-circuit') {
      return trimClosedCircuit(state)
    }
    if (repair.type === 'smooth-point') {
      return smoothRoadPoint(state, repair)
    }
    if (repair.type === 'remove-tree') {
      if (!state.trees[repair.index]) return state
      return patchEditorState(state, {
        trees: state.trees.filter((_, index) => index !== repair.index),
      })
    }
    if (repair.type === 'move-start') {
      if (state.routeKind !== 'circuit') return state
      return patchEditorState(state, {
        start: {
          ratio: Math.max(0, Math.min(0.999_999, repair.ratio)),
          reversed: state.start?.reversed ?? false,
        },
      })
    }
    if (repair.type === 'raise-road-sections') {
      const sectionIds = new Set(repair.sectionIds)
      const points = updateSectionStructures(
        state.points,
        'overpass',
        (point, index) =>
          sectionIds.has(trackPointSectionId(point, index)),
      )
      return points === state.points
        ? state
        : patchEditorState(state, { points })
    }
    const points = updateSectionStructures(
      state.points,
      'surface',
      (_, index) =>
        index === repair.firstSegment || index === repair.secondSegment,
      true,
    )
    return points === state.points
      ? state
      : patchEditorState(state, { points })
  },
  'clear'(state) {
    return patchEditorState(state, {
      points: [],
      splits: [],
      trees: [],
      scenery: [],
      recoveryCheckpoints: [],
      terrain: EMPTY_TERRAIN,
      texturePaint: [],
      sceneryZones: [],
      ...(state.cityscapeAppearance ? { cityscapeAppearance: {} } : {}),
      ...(state.kidsRoomAppearance ? { kidsRoomAppearance: {} } : {}),
    })
  },
  'finalize-draw'(state, command) {
    const points = finalizeDrawGesture(
      state.points,
      command.startIndex,
      command.zoom,
    )
    return points === state.points
      ? state
      : patchEditorState(state, {
          points: assignRoadSectionIds(state, points),
          recoveryCheckpoints: firstStrokeCheckpoint(state, points),
        })
  },
  'normalize-loop'(state) {
    if (state.routeKind !== 'circuit') return state
    const points = normalizeClosedLoop(state.points)
    return points === state.points
      ? state
      : patchEditorState(state, { points })
  },
  'cancel-gesture'(state) {
    // A second finger turns the active edit into a navigation gesture.
    // Restore the pre-touch snapshot without creating an undo/redo entry.
    return state.gestureStart
      ? {
          ...state.gestureStart,
          history: state.history,
          future: state.future,
          gestureStart: null,
          gestureChanged: false,
        }
      : state
  },
  'end-gesture'(state) {
    if (!state.gestureStart) return state
    return {
      ...snapshot(state),
      history: state.gestureChanged
        ? [...state.history, state.gestureStart].slice(-50)
        : state.history,
      future: state.gestureChanged ? [] : state.future,
      gestureStart: null,
      gestureChanged: false,
    }
  },
  'undo'(state) {
    if (state.gestureStart) {
      return {
        ...state.gestureStart,
        history: state.history,
        future: [snapshot(state), ...state.future],
        gestureStart: null,
        gestureChanged: false,
      }
    }
    const previous = state.history.at(-1)
    return previous
      ? {
          ...previous,
          history: state.history.slice(0, -1),
          future: [snapshot(state), ...state.future],
          gestureStart: null,
          gestureChanged: false,
        }
      : state
  },
  'redo'(state) {
    // A retained redo stack is only actionable after the gesture ends.
    if (state.gestureStart) return state
    const next = state.future[0]
    return next
      ? {
          ...next,
          history: [...state.history, snapshot(state)].slice(-50),
          future: state.future.slice(1),
          gestureStart: null,
          gestureChanged: false,
        }
      : state
  },
}

function reduceEditorUnchecked<Kind extends UncheckedCommandType>(
  state: EditorState,
  command: CommandsByType[Kind] & { readonly type: Kind },
): EditorState {
  return editorCommandHandlers[command.type](state, command)
}
