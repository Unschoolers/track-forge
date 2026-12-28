import type { EditorRoadInput, PointerSample } from './editorRoadInput'
import { TREE_SIZE, scenerySquareContains, type ScenerySelection } from '@/domain/track/sceneryTransform'
import type { EditorState } from '@/domain/editor/editorState'
import type { EditorSceneryChoice } from '@/application/appState'
import { isSceneryPosition, sceneryKindBelongsToEnvironment } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import {
  DEFAULT_TERRAIN_BRUSH_RADIUS,
  ROAD_GEOMETRY,
  TERRAIN_LIMITS,
  type TerrainBrushRadius,
} from '@/domain/config'
import { clamp, distance } from '@/domain/geometry/math'
import { EDITOR_ZOOM_LIMITS, minimumEditorZoomOut } from '@/phaser/camera/editorCamera'
import type {
  RoadStructure,
  TerrainBrushKind,
  TrackPoint,
  Vector2,
} from '@/domain/model'
import {
  appendDrawPoint,
  EDITOR_LIMITS,
  nearestControlPoint,
  nearestCheckpointMarker,
  nearestSegmentIndex,
  planPointInsertion,
  nearestTree,
  surfaceForIndex,
  type EditorTool,
} from '@/domain/editor/editorGeometry'
import {
  nearestPathPoint,
  type RoadPath,
} from '@/domain/track/pathBuilder'
import { EditorSplitInput } from '@/phaser/input/editorSplitInput'
import { isSafeRoadRecoverySample } from '@/domain/track/waterExposure'
import type { RoadDecorationBrush } from '@/domain/track/roadDecoration'
import { roadDecorationSectionPicker } from '@/domain/editor/roadDecorationPicker'
import {
  planTerrainCellsInBrush,
  terrainCellKey,
  type TerrainCellCoordinate,
} from '@/domain/terrain/terrainField'
import type { TerrainCell, TerrainMap } from '@/domain/model'

type RoadCrossing = NonNullable<RoadPath['crossings']>[number]
import {
  TERRAIN_CAPACITY_REJECTION,
  TERRAIN_COORDINATE_BOUNDS_REJECTION,
  INVALID_SCENERY_POSITION_REJECTION,
  treePlacementRejection,
  type EditorCommandRejection,
} from '@/domain/editor/editorConstraints'

export type { EditorTool } from '@/domain/editor/editorGeometry'

const SELECTION_DRAG_SCREEN_PIXELS = 8
const DRAW_DRAG_SCREEN_PIXELS = 4
const ROAD_DECORATION_SAMPLES_PER_WIDTH = 4
const ROAD_DECORATION_STROKE_STEP = ROAD_GEOMETRY.surfaceWidth / ROAD_DECORATION_SAMPLES_PER_WIDTH

function crossesCircuitSnapBoundary(editor: EditorState, position: Vector2): boolean {
  const [first] = editor.points
  const last = editor.points.at(-1)
  if (editor.routeKind !== 'circuit' || !first || !last || first === last) return false
  const radius = EDITOR_LIMITS.closeDistance
  return (distance(first, last) < radius) !== (distance(first, position) < radius)
}

function terrainCellMatchesBrush(
  cell: TerrainCell | undefined,
  kind: TerrainBrushKind,
): boolean {
  if (kind === 'ground') return cell === undefined
  if (kind === 'hill2') return cell?.kind === 'hill' && cell.level === 2
  if (kind === 'hill') return cell?.kind === 'hill' && cell.level !== 2
  return cell?.kind === kind
}

export type { EditorCamera } from '@/phaser/camera/editorCamera'

export type { PointerSample } from './editorRoadInput'

export interface TerrainBrush {
  readonly kind: TerrainBrushKind
  readonly radius: TerrainBrushRadius
}

export interface TerrainCellPreview {
  readonly revision: number
  readonly position: Vector2
  readonly radius: TerrainBrushRadius
  readonly cells: readonly TerrainCellCoordinate[]
  readonly dirtyCells: readonly TerrainCellCoordinate[]
  readonly kind: TerrainBrushKind
}

type TerrainPreviewDraft = Omit<TerrainCellPreview, 'cells'>

export interface TerrainImpactPreview extends TerrainCellPreview {
  readonly baseTerrain: TerrainMap
  readonly baseCellsByBucket: ReadonlyMap<string, readonly TerrainCell[]>
  readonly changedCellsByBucket: ReadonlyMap<string, readonly TerrainCellCoordinate[]>
}

export const TERRAIN_PREVIEW_BUCKET_SPAN = 8

export function terrainPreviewBucketKey(column: number, row: number): string {
  return `${Math.floor(column / TERRAIN_PREVIEW_BUCKET_SPAN)}:${Math.floor(row / TERRAIN_PREVIEW_BUCKET_SPAN)}`
}

interface TerrainStroke {
  readonly kind: TerrainBrushKind
  readonly radius: TerrainBrushRadius
  readonly baseTerrain: TerrainMap
  readonly baseCellsByKey: ReadonlyMap<string, TerrainCell>
  baseCellsByBucket: ReadonlyMap<string, readonly TerrainCell[]> | undefined
  readonly cellsByKey: Map<string, TerrainCellCoordinate>
  readonly changedCellsByBucket: Map<string, TerrainCellCoordinate[]>
  candidateCellCount: number
  lastWorld: Vector2 | undefined
  revision: number
  rejected: boolean
  sparseCells: { readonly revision: number; readonly cells: readonly TerrainCellCoordinate[] } | undefined
  preview: TerrainPreviewDraft | undefined
}

interface SceneryGesture {
  readonly type: 'tree' | 'prop' | 'empty'
  readonly index: number
  readonly source: Vector2 | undefined
  readonly environmentId: EditorState['environmentId']
  readonly choice: EditorSceneryChoice
  readonly start: Vector2
  readonly offset: Vector2
  position: Vector2
  dragging: boolean
}

interface SceneryHit {
  readonly type: 'tree' | 'prop'
  readonly index: number
  readonly source: Vector2
  readonly distance: number
}

interface DecorationStroke {
  readonly brush: RoadDecorationBrush
  readonly pickSection: (world: Vector2) => number
  readonly visited: Set<number>
  lastWorld?: Vector2
}

export interface EditorInputDependencies extends EditorRoadInput {
  readonly decoration?: () => RoadDecorationBrush
  readonly structure?: () => RoadStructure
  readonly terrainBrush?: () => TerrainBrush
  readonly sceneryChoice?: () => EditorSceneryChoice
  readonly worldPoint?: (pointer: PointerSample) => Vector2
  readonly polygonContains?: (point: Vector2, polygon: readonly Vector2[]) => boolean
  readonly onCameraChanged?: () => void
  readonly viewport?: () => { readonly width: number; readonly height: number }
  readonly onCrossingSelected?: (key: string | null) => void
  readonly onPointSelected?: (index: number | null) => void
  readonly onScenerySelected?: (target: ScenerySelection | null) => void
  readonly onRejected?: (rejection: EditorCommandRejection) => void
}

function pointInPolygon(
  point: Vector2,
  polygon: readonly Vector2[],
): boolean {
  let inside = false
  for (
    let index = 0, previous = polygon.length - 1;
    index < polygon.length;
    previous = index, index += 1
  ) {
    const currentPoint = polygon[index]
    const previousPoint = polygon[previous]
    if (!currentPoint || !previousPoint) continue
    const intersects =
      currentPoint.y > point.y !== previousPoint.y > point.y &&
      point.x <
        ((previousPoint.x - currentPoint.x) *
          (point.y - currentPoint.y)) /
          (previousPoint.y - currentPoint.y) +
          currentPoint.x
    if (intersects) inside = !inside
  }
  return inside
}

export class EditorInputController {
  private activePointer: number | undefined
  private gestureTool: EditorTool | undefined
  private gestureHasTransaction = false
  private readonly pointers = new Map<number, PointerSample>()
  private navigating = false
  private navAnchor: { center: Vector2; distance: number } | undefined
  private lastScreen: Vector2 | undefined
  private selectedPoint = -1
  private selectionStart: PointerSample | undefined
  private selectionPoints: readonly TrackPoint[] | undefined
  private roadPreview: { readonly index: number; readonly position: Vector2 } | undefined
  private checkpointGesture: { start: PointerSample; mark: number | undefined; dragging: boolean } | undefined
  private drawStartIndex = 0
  private pendingDrawStart: { screen: Vector2; world: Vector2 } | undefined
  private sceneryGesture: SceneryGesture | undefined
  private terrainPreviewRevision = 0
  private terrainStroke: TerrainStroke | undefined
  private decorationStroke: DecorationStroke | undefined
  private indexTerrainCells(cells: readonly TerrainCell[]): ReadonlyMap<string, readonly TerrainCell[]> {
    const buckets = new Map<string, TerrainCell[]>()
    for (const cell of cells) {
      const key = terrainPreviewBucketKey(cell.column, cell.row)
      const bucket = buckets.get(key)
      if (bucket) bucket.push(cell)
      else buckets.set(key, [cell])
    }
    return buckets
  }

  private readonly split: EditorSplitInput

  constructor(private readonly dependencies: EditorInputDependencies) {
    this.split = new EditorSplitInput(dependencies, pointer => this.worldPosition(pointer))
  }

  hasSplitDraft() { return this.split.hasSplitDraft() }
  cancelSplit() { this.split.cancelSplit() }
  splitPreview() { return this.split.splitPreview() }
  splitHandles() { return this.split.splitHandles() }
  removeSplit() { this.split.removeSplit() }

  pointerDown(pointer: PointerSample): void {
    this.pointers.set(pointer.id, pointer)
    if (this.pointers.size >= 2) {
      if (!this.navigating && this.activePointer !== undefined) {
        this.abortGesture()
      }
      this.navigating = true
      this.navAnchor = this.pinchSample()
      return
    }
    if (this.navigating || this.activePointer !== undefined) return
    this.activePointer = pointer.id
    this.gestureTool = this.dependencies.tool()
    this.selectionStart = this.gestureTool === 'select' ? pointer : undefined
    this.selectionPoints = undefined
    this.roadPreview = undefined
    this.lastScreen = pointer
    this.drawStartIndex = this.dependencies.editor().points.length
    if (this.gestureTool === 'split') {
      this.split.pointerDown(pointer)
      return
    }
    this.gestureHasTransaction = this.gestureTool !== 'pan' &&
      !(this.gestureTool === 'tree' && this.dependencies.sceneryChoice)
    if (this.gestureHasTransaction) {
      this.dependencies.dispatch({ type: 'begin-gesture' })
    }
    if (this.gestureTool === 'draw') {
      // Wait for a stroke or tap so a pinch can start without rebuilding the road.
      this.pendingDrawStart = { screen: pointer, world: this.worldPosition(pointer) }
    } else {
      this.applyTool(pointer, 'down')
    }
  }

  private belowDragThreshold(pointer: PointerSample): boolean {
    const start = this.pendingDrawStart
    if (start && distance(pointer, start.screen) < DRAW_DRAG_SCREEN_PIXELS) return true
    if (this.gestureTool === 'select' && this.selectedPoint >= 0 && !this.roadPreview) {
      const origin = this.selectionStart
      if (origin && Math.hypot(pointer.x - origin.x, pointer.y - origin.y) < SELECTION_DRAG_SCREEN_PIXELS) return true
    }
    return false
  }

  pointerMove(pointer: PointerSample): void {
    if (!this.pointers.has(pointer.id)) return
    this.pointers.set(pointer.id, pointer)
    if (this.navigating) {
      this.updateNavigationCamera()
      return
    }
    if (pointer.id !== this.activePointer) return
    if (this.gestureTool !== this.dependencies.tool()) {
      this.abortGesture()
      return
    }
    if (this.gestureTool === 'split') {
      this.split.pointerMove(pointer)
      return
    }
    const previous = this.lastScreen
    if (this.dependencies.tool() === 'pan' && previous) {
      this.dependencies.camera.x -=
        (pointer.x - previous.x) / this.dependencies.camera.zoom
      this.dependencies.camera.y -=
        (pointer.y - previous.y) / this.dependencies.camera.zoom
      this.dependencies.onCameraChanged?.()
    } else {
      if (this.belowDragThreshold(pointer)) return
      this.commitPendingDrawStart()
      this.applyTool(pointer, 'move')
    }
    this.lastScreen = pointer
  }

  private updateNavigationCamera(): void {
    const next = this.pinchSample()
    const previous = this.navAnchor
    this.navAnchor = next
    if (!next || !previous) return
    const camera = this.dependencies.camera
    const viewport = this.dependencies.viewport?.() ?? { width: 0, height: 0 }
    const oldZoom = camera.zoom
    const zoom = clamp(oldZoom * next.distance / previous.distance, minimumEditorZoomOut(oldZoom, viewport), EDITOR_ZOOM_LIMITS.maximum)
    const worldX = camera.x + (previous.center.x - viewport.width / 2) / oldZoom
    const worldY = camera.y + (previous.center.y - viewport.height / 2) / oldZoom
    camera.zoom = zoom
    camera.x = worldX - (next.center.x - viewport.width / 2) / zoom
    camera.y = worldY - (next.center.y - viewport.height / 2) / zoom
    this.dependencies.onCameraChanged?.()
  }

  pointerUp(pointer: PointerSample): void {
    if (pointer.id === this.activePointer && !this.navigating) this.finishActiveTool(pointer)
    this.releasePointer(pointer.id, true)
  }

  private finishActiveTool(pointer: PointerSample): void {
    if (this.sceneryGesture) this.updateSceneryGesture(pointer)
    if (this.gestureTool === 'draw') this.finishDrawStroke(pointer)
    if (this.gestureTool === 'checkpoint') this.finishCheckpointGesture(pointer)
    if (this.gestureTool === 'select') this.finishRoadPointGesture(pointer)
    if (this.gestureTool === 'split') this.split.pointerUp(pointer)
    if (this.gestureTool !== 'decorate') return
    if (this.dependencies.tool() === 'decorate') this.paintDecorationAt(this.worldPosition(pointer))
    else this.abortGesture()
  }

  private finishRoadPointGesture(pointer: PointerSample): void {
    const preview = this.roadPointPreview()
    this.roadPreview = undefined
    const position = this.worldPosition(pointer)
    if (this.split.finishPointGesture(position)) return
    if (!preview || this.dependencies.tool() !== 'select') return
    const original = this.selectionPoints?.[preview.index]
    if (original && (position.x !== original.x || position.y !== original.y)) {
      this.dependencies.dispatch({ type: 'move-point', index: preview.index, point: position })
    }
    // Clear the context panel after a drag so it cannot cover the next touch.
    this.dependencies.onPointSelected?.(null)
  }

  pointerCancel(id: number): void {
    this.releasePointer(id, false)
  }

  cancelActiveGesture(): void {
    this.abortGesture()
    this.pointers.clear()
    this.navigating = false
    this.navAnchor = undefined
    this.terrainStroke = undefined
  }

  navigationActive(): boolean {
    return this.navigating
  }

  private releasePointer(id: number, commit: boolean): void {
    if (!this.pointers.delete(id)) return
    if (this.navigating) {
      this.navAnchor = this.pinchSample()
      if (this.pointers.size === 0) this.navigating = false
      return
    }
    if (commit) this.finishPointer(id, true)
    else this.abortGesture()
  }

  private abortGesture(): void {
    if (this.activePointer === undefined) return
    this.split.abort()
    this.terrainStroke = undefined
    this.decorationStroke = undefined
    this.sceneryGesture = undefined
    this.checkpointGesture = undefined
    this.pendingDrawStart = undefined
    if (this.gestureTool === 'select') {
      if (this.selectedPoint >= 0) this.dependencies.onPointSelected?.(null)
      else this.dependencies.onCrossingSelected?.(null)
    }
    if (this.gestureHasTransaction) {
      this.dependencies.dispatch({ type: 'cancel-gesture' })
    }
    this.gestureHasTransaction = false
    this.activePointer = undefined
    this.gestureTool = undefined
    this.lastScreen = undefined
    this.selectedPoint = -1
    this.selectionStart = undefined
    this.selectionPoints = undefined
    this.roadPreview = undefined
    this.drawStartIndex = 0
  }

  private pinchSample(): { center: Vector2; distance: number } | undefined {
    const [a, b] = [...this.pointers.values()]
    if (!a || !b) return undefined
    return {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    }
  }

  private finishPointer(id: number, commitTerrain: boolean): void {
    if (id !== this.activePointer) return
    const tool = this.dependencies.tool()
    const sceneryGesture = this.sceneryGesture
    if (sceneryGesture) {
      if (tool !== 'tree' || !this.sceneryGestureValid()) {
        this.abortGesture()
        return
      }
      this.commitSceneryGesture(sceneryGesture)
    }
    if (tool === 'draw' && this.gestureTool === 'draw') {
      this.commitPendingDrawStart('tap')
      this.dependencies.dispatch({
        type: 'finalize-draw',
        startIndex: this.drawStartIndex,
        zoom: this.dependencies.camera.zoom,
      })
      this.dependencies.dispatch({ type: 'normalize-loop' })
    }
    if (commitTerrain) {
      this.commitTerrainStroke()
    } else {
      this.terrainStroke = undefined
    }
    if (this.gestureHasTransaction) {
      this.dependencies.dispatch({ type: 'end-gesture' })
    }
    this.gestureHasTransaction = false
    this.activePointer = undefined
    this.gestureTool = undefined
    this.lastScreen = undefined
    this.selectedPoint = -1
    this.selectionStart = undefined
    this.selectionPoints = undefined
    this.roadPreview = undefined
    this.drawStartIndex = 0
    this.pendingDrawStart = undefined
    this.checkpointGesture = undefined
    this.decorationStroke = undefined
  }

  zoomBy(delta: number): void {
    this.dependencies.camera.zoom = clamp(
      this.dependencies.camera.zoom + delta,
      minimumEditorZoomOut(this.dependencies.camera.zoom, this.dependencies.viewport?.() ?? { width: 0, height: 0 }),
      EDITOR_ZOOM_LIMITS.maximum,
    )
    this.dependencies.onCameraChanged?.()
  }

  roadPointPreview(): typeof this.roadPreview {
    return this.dependencies.editor().points === this.selectionPoints ? this.roadPreview : undefined
  }

  selectedControlPoint(): number {
    return this.selectedPoint
  }

  sceneryPreview(): { type: 'tree' | 'prop'; index: number; position: Vector2 } | null {
    const gesture = this.sceneryGesture
    if (!gesture || gesture.type === 'empty' || !gesture.dragging || !this.sceneryGestureValid()) return null
    return { type: gesture.type, index: gesture.index, position: gesture.position }
  }

  private worldPosition(pointer: PointerSample): Vector2 {
    return this.dependencies.worldPoint?.(pointer) ?? {
      x: pointer.x / this.dependencies.camera.zoom + this.dependencies.camera.x,
      y: pointer.y / this.dependencies.camera.zoom + this.dependencies.camera.y,
    }
  }

  private sceneryGestureValid(): boolean {
    const gesture = this.sceneryGesture
    if (!gesture || this.dependencies.tool() !== 'tree') return false
    const editor = this.dependencies.editor()
    return editor.environmentId === gesture.environmentId &&
      this.dependencies.sceneryChoice?.() === gesture.choice &&
      (gesture.type === 'empty' || (gesture.type === 'tree' ? editor.trees[gesture.index] : editor.scenery[gesture.index]) === gesture.source)
  }

  private beginSceneryGesture(pointer: PointerSample, world: Vector2): void {
    const editor = this.dependencies.editor()
    const choice = this.dependencies.sceneryChoice?.() ?? 'tree'
    const candidates: SceneryHit[] = []
    const margin = 12 / this.dependencies.camera.zoom
    const art = getTrackEnvironment(editor.environmentId).scenery
    editor.trees.forEach((source, index) => {
      const distance = Math.hypot(world.x - source.x, world.y - source.y)
      if (scenerySquareContains(TREE_SIZE / 2, source, world.x - source.x, world.y - source.y, margin)) candidates.push({ type: 'tree', index, source, distance })
    })
    editor.scenery.forEach((source, index) => {
      if (!sceneryKindBelongsToEnvironment(source.kind, editor.environmentId)) return
      const radius = art[source.kind]?.radius ?? 0
      const distance = Math.hypot(world.x - source.x, world.y - source.y)
      if (scenerySquareContains(radius, source, world.x - source.x, world.y - source.y, margin)) candidates.push({ type: 'prop', index, source, distance })
    })
    // Trees are drawn after themed props, and later items win an exact tie.
    candidates.sort((a, b) => a.distance - b.distance || (a.type === b.type ? b.index - a.index : a.type === 'tree' ? -1 : 1))
    const hit = candidates[0]
    this.sceneryGesture = {
      type: hit?.type ?? 'empty',
      index: hit?.index ?? -1,
      source: hit?.source,
      environmentId: editor.environmentId,
      choice,
      start: { x: pointer.x, y: pointer.y },
      offset: hit
        ? { x: world.x - hit.source.x, y: world.y - hit.source.y }
        : { x: 0, y: 0 },
      position: hit?.source ?? world,
      dragging: false,
    }
  }

  private updateSceneryGesture(pointer: PointerSample): void {
    const gesture = this.sceneryGesture
    if (!gesture || !this.sceneryGestureValid()) return
    if (Math.hypot(pointer.x - gesture.start.x, pointer.y - gesture.start.y) >= 6) gesture.dragging = true
    const world = this.worldPosition(pointer)
    gesture.position = { x: world.x - gesture.offset.x, y: world.y - gesture.offset.y }
  }

  private commitSceneryGesture(gesture: SceneryGesture): void {
    this.sceneryGesture = undefined
    if (gesture.choice === 'erase-scenery') {
      this.commitSceneryErase(gesture)
      return
    }
    if (gesture.type !== 'empty' && !gesture.dragging) {
      this.dependencies.onScenerySelected?.({ type: gesture.type, index: gesture.index })
      return
    }
    if (gesture.type === 'empty' && gesture.dragging) return
    if (gesture.type === 'empty') this.dependencies.onScenerySelected?.(null)
    this.commitSceneryPlacement(gesture, gesture.choice)
  }

  private commitSceneryErase(gesture: SceneryGesture): void {
    this.dependencies.onScenerySelected?.(null)
    if (gesture.dragging || gesture.type === 'empty') return
    this.dependencies.dispatch({ type: gesture.type === 'tree' ? 'erase-tree' : 'erase-scenery-prop', index: gesture.index })
  }

  private commitSceneryPlacement(
    gesture: SceneryGesture,
    choice: Exclude<EditorSceneryChoice, 'erase-scenery'>,
  ): void {
    const rejection = treePlacementRejection(this.dependencies.editor().terrain, gesture.position)
    if (rejection || !isSceneryPosition(gesture.position)) {
      this.dependencies.onRejected?.(rejection ?? INVALID_SCENERY_POSITION_REJECTION)
      return
    }
    if (gesture.type === 'tree') this.dependencies.dispatch({ type: 'move-tree', index: gesture.index, position: gesture.position })
    else if (gesture.type === 'prop') this.dependencies.dispatch({ type: 'move-scenery-prop', index: gesture.index, position: gesture.position })
    else if (choice === 'tree') this.dependencies.dispatch({ type: 'add-tree', tree: gesture.position })
    else this.dependencies.dispatch({ type: 'add-scenery-prop', prop: { kind: choice, ...gesture.position } })
  }

  terrainCellPreview(): TerrainCellPreview | null {
    const stroke = this.terrainStroke
    return stroke?.preview ? { ...stroke.preview, cells: this.terrainStrokeCells(stroke) } : null
  }

  terrainImpactPreview(): TerrainImpactPreview | null {
    const stroke = this.terrainStroke
    const preview = stroke?.preview
    if (!stroke || !preview) return null
    stroke.baseCellsByBucket ??= this.indexTerrainCells(stroke.baseTerrain.cells)
    return {
      ...preview,
      cells: this.terrainStrokeCells(stroke),
      baseTerrain: stroke.baseTerrain,
      baseCellsByBucket: stroke.baseCellsByBucket,
      changedCellsByBucket: stroke.changedCellsByBucket,
    }
  }

  private commitTerrainStroke(): void {
    const stroke = this.terrainStroke
    if (!stroke) return
    this.terrainStroke = undefined
    if (stroke.rejected || stroke.cellsByKey.size === 0) return
    const cells = [...stroke.cellsByKey.values()].sort(
      (left, right) => left.row - right.row || left.column - right.column,
    )
    this.dependencies.dispatch({
      type: 'paint-terrain',
      cells,
      kind: stroke.kind,
    })
  }

  private terrainStrokeCells(stroke: TerrainStroke): readonly TerrainCellCoordinate[] {
    if (stroke.sparseCells?.revision === stroke.revision) return stroke.sparseCells.cells
    const cells = [...stroke.cellsByKey.values()].sort((left, right) => left.row - right.row || left.column - right.column)
    stroke.sparseCells = { revision: stroke.revision, cells }
    return cells
  }

  private addTerrainStrokeCell(stroke: TerrainStroke, cell: TerrainCellCoordinate): 'unchanged' | 'added' | 'rejected' {
    const key = terrainCellKey(cell)
    if (stroke.cellsByKey.has(key)) return 'unchanged'
    const baseCell = stroke.baseCellsByKey.get(key)
    if (terrainCellMatchesBrush(baseCell, stroke.kind)) return 'unchanged'
    if (stroke.kind !== 'ground' && baseCell === undefined && stroke.candidateCellCount >= TERRAIN_LIMITS.maximumCells) {
      this.rejectTerrainStroke(TERRAIN_CAPACITY_REJECTION)
      return 'rejected'
    }
    stroke.cellsByKey.set(key, cell)
    const bucketKey = terrainPreviewBucketKey(cell.column, cell.row)
    const bucket = stroke.changedCellsByBucket.get(bucketKey)
    if (bucket) bucket.push(cell)
    else stroke.changedCellsByBucket.set(bucketKey, [cell])
    if (stroke.kind === 'ground') stroke.candidateCellCount -= 1
    else if (baseCell === undefined) stroke.candidateCellCount += 1
    return 'added'
  }

  private paintTerrainAt(world: Vector2): void {
    const stroke = this.terrainStroke ?? this.startTerrainStroke()
    if (stroke.rejected) return
    const start = stroke.lastWorld ?? world
    const distance = Math.hypot(world.x - start.x, world.y - start.y)
    const divisions = Math.max(1, Math.ceil(distance / 16))
    const dirtyCells = this.collectTerrainStrokeCells(stroke, world, start, divisions)
    if (!dirtyCells) return
    stroke.lastWorld = { ...world }
    this.updateTerrainStrokePreview(stroke, world, dirtyCells)
  }

  private startTerrainStroke(): TerrainStroke {
    const brush = this.dependencies.terrainBrush?.() ?? {
      kind: 'hill' as const,
      radius: DEFAULT_TERRAIN_BRUSH_RADIUS,
    }
    const baseTerrain = this.dependencies.editor().terrain
    const stroke: TerrainStroke = {
        kind: brush.kind,
        radius: brush.radius,
        baseTerrain,
        baseCellsByKey: new Map(baseTerrain.cells.map((cell) => [
          terrainCellKey(cell),
          cell,
        ])),
        baseCellsByBucket: undefined,
        cellsByKey: new Map(),
        changedCellsByBucket: new Map(),
        candidateCellCount: baseTerrain.cells.length,
        lastWorld: undefined,
        revision: this.terrainPreviewRevision,
        rejected: false,
        sparseCells: undefined,
        preview: undefined,
      }
    this.terrainStroke = stroke
    return stroke
  }

  private collectTerrainStrokeCells(
    stroke: TerrainStroke,
    world: Vector2,
    start: Vector2,
    divisions: number,
  ): TerrainCellCoordinate[] | undefined {
    const dirtyCells: TerrainCellCoordinate[] = []
    for (let step = stroke.lastWorld ? 1 : 0; step <= divisions; step += 1) {
      const ratio = step / divisions
      const position = {
        x: start.x + (world.x - start.x) * ratio,
        y: start.y + (world.y - start.y) * ratio,
      }
      const brush = planTerrainCellsInBrush(position, stroke.radius)
      if (!brush.ok) {
        this.rejectTerrainStroke(TERRAIN_COORDINATE_BOUNDS_REJECTION)
        return undefined
      }
      for (const cell of brush.cells) {
        const result = this.addTerrainStrokeCell(stroke, cell)
        if (result === 'rejected') return undefined
        if (result === 'unchanged') continue
        dirtyCells.push(cell)
      }
    }
    return dirtyCells
  }

  private updateTerrainStrokePreview(
    stroke: TerrainStroke,
    world: Vector2,
    dirtyCells: TerrainCellCoordinate[],
  ): void {
    const changed = dirtyCells.length > 0
    if (changed) {
      this.terrainPreviewRevision += 1
      stroke.revision = this.terrainPreviewRevision
      stroke.sparseCells = undefined
    }
    stroke.preview = {
      revision: stroke.revision,
      position: { ...world },
      radius: stroke.radius,
      dirtyCells: changed
        ? dirtyCells.sort(
            (left, right) =>
              left.row - right.row || left.column - right.column,
          )
        : (stroke.preview?.dirtyCells ?? []),
      kind: stroke.kind,
    }
  }

  private rejectTerrainStroke(rejection: EditorCommandRejection): void {
    const stroke = this.terrainStroke
    if (!stroke) return
    stroke.cellsByKey.clear()
    stroke.preview = undefined
    stroke.rejected = true
    this.dependencies.onRejected?.(rejection)
  }

  private commitPendingDrawStart(phase: 'tap' | 'stroke' = 'stroke'): void {
    const start = this.pendingDrawStart
    if (!start) return
    this.pendingDrawStart = undefined
    this.drawRoadAt(start.world, phase)
  }

  private finishDrawStroke(pointer: PointerSample): void {
    if (this.dependencies.tool() !== 'draw' || this.belowDragThreshold(pointer)) return
    this.commitPendingDrawStart()
    const world = this.worldPosition(pointer)
    const crossedSnapBoundary = crossesCircuitSnapBoundary(this.dependencies.editor(), world)
    if (crossedSnapBoundary || (this.lastScreen && distance(pointer, this.lastScreen) > 0)) {
      this.drawRoadAt(world, 'stroke', crossedSnapBoundary)
    }
  }

  private drawRoadAt(world: Vector2, phase: 'tap' | 'stroke' = 'stroke', includeEndpoint = false): void {
    const editor = this.dependencies.editor()
    const points = appendDrawPoint(
      editor.points,
      world,
      this.dependencies.surface(),
      this.dependencies.camera.zoom,
      { keepLast: phase === 'stroke' && editor.points.length <= this.drawStartIndex, includeEndpoint },
    )
    if (points === editor.points) return
    const point = points.at(-1)
    if (!point) return
    if (points.length === editor.points.length) {
      this.dependencies.dispatch({ type: 'move-point', index: points.length - 1, point })
    } else {
      this.dependencies.dispatch({ type: 'add-point', point })
    }
  }


  private beginCheckpointGesture(pointer: PointerSample, world: Vector2): void {
    const path = this.dependencies.path?.()
    if (!path || path.totalLength <= 0) return
    const mark = nearestCheckpointMarker(
      path.points, path.closed, this.dependencies.editor().recoveryCheckpoints,
      world, this.dependencies.camera.zoom,
    )
    this.checkpointGesture = { start: pointer, mark, dragging: false }
  }

  private updateCheckpointGesture(pointer: PointerSample): void {
    const gesture = this.checkpointGesture
    if (!gesture || gesture.mark === undefined) return
    if (!gesture.dragging &&
        Math.hypot(pointer.x - gesture.start.x, pointer.y - gesture.start.y) < SELECTION_DRAG_SCREEN_PIXELS) return
    gesture.dragging = true
    const path = this.dependencies.path?.()
    if (!path?.totalLength) return
    const samples = path.closed ? path.points.length : path.points.length - 1
    const previousIndex = Math.round(gesture.mark * samples)
    const world = this.worldPosition(pointer)
    const nearby = nearestPathPoint(path, world, previousIndex, 80)
    const nearest = nearby && nearby.distance <= ROAD_GEOMETRY.onRoadRadius + 10 / this.dependencies.camera.zoom
      ? nearby : nearestPathPoint(path, world)
    if (!nearest || nearest.distance > ROAD_GEOMETRY.onRoadRadius + 10 / this.dependencies.camera.zoom ||
        !isSafeRoadRecoverySample(path, nearest.index)) return
    const to = nearest.point.distance / path.totalLength
    if (to === gesture.mark || to >= 1 || this.dependencies.editor().recoveryCheckpoints
      .some(mark => mark !== gesture.mark && Math.abs(mark - to) * path.totalLength < 18)) return
    this.dependencies.dispatch({ type: 'move-recovery-checkpoint', from: gesture.mark, to })
    gesture.mark = to
  }

  private finishCheckpointGesture(pointer: PointerSample): void {
    const gesture = this.checkpointGesture
    if (!gesture) return
    this.updateCheckpointGesture(pointer)
    if (gesture.dragging) return
    if (gesture.mark !== undefined) {
      this.dependencies.dispatch({ type: 'toggle-recovery-checkpoint', ratio: gesture.mark })
      return
    }
    if (Math.hypot(pointer.x - gesture.start.x, pointer.y - gesture.start.y) >= SELECTION_DRAG_SCREEN_PIXELS) return
    const path = this.dependencies.path?.()
    if (!path?.totalLength) return
    const nearest = nearestPathPoint(path, this.worldPosition(pointer))
    if (!nearest || nearest.distance > ROAD_GEOMETRY.onRoadRadius + 10 / this.dependencies.camera.zoom ||
        !isSafeRoadRecoverySample(path, nearest.index)) return
    const ratio = nearest.point.distance / path.totalLength
    if (ratio < 1 && !this.dependencies.editor().recoveryCheckpoints
      .some(mark => Math.abs(mark - ratio) * path.totalLength < 18)) {
      this.dependencies.dispatch({ type: 'toggle-recovery-checkpoint', ratio })
    }
  }

  private applyTool(pointer: PointerSample, phase: 'down' | 'move'): void {
    const world = this.worldPosition(pointer)
    switch (this.dependencies.tool()) {
      case 'draw': this.drawRoadAt(world); break
      case 'insert': this.insertPointAt(world, phase); break
      case 'tree': this.applyTreeTool(pointer, world, phase); break
      case 'start': this.applyStartTool(world, phase); break
      case 'checkpoint': this.applyCheckpointTool(pointer, world, phase); break
      case 'select': this.applySelectTool(world, phase); break
      case 'paint': this.applyPaintTool(world); break
      case 'decorate': this.applyDecorationTool(world, phase); break
      case 'structure': this.applyStructureTool(world); break
      case 'terrain': this.paintTerrainAt(world); break
      case 'erase': this.eraseAt(world, phase); break
    }
  }

  private applyCheckpointTool(pointer: PointerSample, world: Vector2, phase: 'down' | 'move'): void {
    if (phase === 'down') this.beginCheckpointGesture(pointer, world)
    else this.updateCheckpointGesture(pointer)
  }

  private applyDecorationTool(world: Vector2, phase: 'down' | 'move'): void {
    if (phase === 'down') {
      const path = this.dependencies.path?.()
      if (!path) return
      this.decorationStroke = {
        brush: this.dependencies.decoration?.() ?? 'crosswalk',
        pickSection: roadDecorationSectionPicker(path),
        visited: new Set(),
      }
    }
    this.paintDecorationAt(world)
  }

  private paintDecorationAt(world: Vector2): void {
    const stroke = this.decorationStroke
    if (!stroke) return
    const previous = stroke.lastWorld ?? world
    const travel = distance(previous, world)
    if (!Number.isFinite(travel) || (stroke.lastWorld && travel === 0)) return
    const divisions = Math.max(1, Math.ceil(travel / ROAD_DECORATION_STROKE_STEP))
    const indices: number[] = []
    for (let step = 1; step <= divisions; step += 1) {
      const ratio = step / divisions
      const index = stroke.pickSection({
        x: previous.x + (world.x - previous.x) * ratio,
        y: previous.y + (world.y - previous.y) * ratio,
      })
      if (index < 0 || stroke.visited.has(index)) continue
      stroke.visited.add(index)
      indices.push(index)
    }
    stroke.lastWorld = world
    if (indices.length) this.dependencies.dispatch({ type: 'paint-section-decoration', indices, decoration: stroke.brush })
  }

  private insertPointAt(world: Vector2, phase: 'down' | 'move'): void {
    if (phase !== 'down') return
    const editor = this.dependencies.editor()
    const segment = nearestSegmentIndex(editor.points, world, this.dependencies.camera.zoom)
    if (segment < 0) return
    const insertion = planPointInsertion(editor.points, segment, world)
    if (insertion) this.dependencies.dispatch({ type: 'insert-point', ...insertion })
  }

  private applyTreeTool(pointer: PointerSample, world: Vector2, phase: 'down' | 'move'): void {
    if (this.dependencies.sceneryChoice) {
      if (phase === 'down') this.beginSceneryGesture(pointer, world)
      else this.updateSceneryGesture(pointer)
      return
    }
    if (phase !== 'down') return
    const rejection = treePlacementRejection(this.dependencies.editor().terrain, world)
    if (rejection) this.dependencies.onRejected?.(rejection)
    else if (!this.dependencies.sceneryChoice) this.dependencies.dispatch({ type: 'add-tree', tree: world })
  }

  private applyStartTool(world: Vector2, phase: 'down' | 'move'): void {
    if (phase !== 'down' || this.dependencies.editor().routeKind !== 'circuit') return
    const path = this.dependencies.path?.()
    if (!path) return
    const nearest = nearestPathPoint(path, world)
    if (nearest && path.totalLength > 0) {
      this.dependencies.dispatch({ type: 'set-track-start', ratio: nearest.point.distance / path.totalLength })
    }
  }

  private applySelectTool(world: Vector2, phase: 'down' | 'move'): void {
    if (phase === 'down') {
      this.selectEditorTarget(world)
      return
    }
    if (!this.split.previewPoint(world) && this.selectedPoint >= 0) this.roadPreview = { index: this.selectedPoint, position: world }
  }

  private selectEditorTarget(world: Vector2): void {
    const editor = this.dependencies.editor()
    const point = nearestControlPoint(editor.points, world, this.dependencies.camera.zoom)
    const crossing = this.nearestCrossing(world)
    const control = editor.points[point]
    const controlDistance = control ? distance(control, world) : Infinity
    if (this.split.selectPoint(world, Math.min(controlDistance, crossing?.distance ?? Infinity))) {
      this.setSelection(-1, null)
      return
    }
    if (crossing && crossing.distance < controlDistance) {
      this.setSelection(-1, crossing.candidate.key)
      return
    }
    this.setSelection(point, null)
  }

  private setSelection(point: number, crossing: string | null): void {
    this.selectedPoint = point
    this.selectionPoints = this.dependencies.editor().points
    this.dependencies.onCrossingSelected?.(crossing)
    this.dependencies.onPointSelected?.(point >= 0 ? point : null)
  }

  private nearestCrossing(world: Vector2): { candidate: RoadCrossing; distance: number } | undefined {
    const crossings = this.dependencies.path?.().crossings ?? []
    const contains = this.dependencies.polygonContains ?? pointInPolygon
    let nearest: { candidate: RoadCrossing; distance: number } | undefined
    for (const candidate of crossings) {
      if (!contains(world, candidate.polygon)) continue
      const distance = Math.hypot(candidate.position.x - world.x, candidate.position.y - world.y)
      if (!nearest || distance < nearest.distance) nearest = { candidate, distance }
    }
    return nearest
  }

  private applyPaintTool(world: Vector2): void {
    const editor = this.dependencies.editor()
    const index = nearestSegmentIndex(editor.points, world, this.dependencies.camera.zoom)
    if (index < 0) return
    this.dependencies.dispatch({ type: 'paint-point', index, surface: surfaceForIndex(this.dependencies.surface(), index) })
  }

  private applyStructureTool(world: Vector2): void {
    const editor = this.dependencies.editor()
    const index = nearestSegmentIndex(editor.points, world, this.dependencies.camera.zoom)
    if (index < 0) return
    this.dependencies.dispatch({
      type: 'paint-section-structure', index, structure: this.dependencies.structure?.() ?? 'overpass',
    })
  }

  private eraseAt(world: Vector2, phase: 'down' | 'move'): void {
    if (phase !== 'down') return
    const editor = this.dependencies.editor()
    const point = nearestControlPoint(editor.points, world, this.dependencies.camera.zoom)
    if (point >= 0) {
      this.dependencies.dispatch({ type: 'erase-point', index: point })
      return
    }
    const tree = nearestTree(editor.trees, world, this.dependencies.camera.zoom)
    if (tree >= 0) this.dependencies.dispatch({ type: 'erase-tree', index: tree })
  }
}
