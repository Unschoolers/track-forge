import type { SceneryProp, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { TERRAIN_LIMITS, WORLD_ELEVATION } from '@/domain/config'
import { distance, wrapAngleRadians } from '@/domain/geometry/math'
import type {
  RoadSplit,
  RouteKind,
  SurfaceId,
  TerrainMap,
  TrackPoint,
  Tree,
  Vector2,
} from '@/domain/model'
import { terrainCellKey } from '@/domain/terrain/terrainField'
import { textureMaterialsForEnvironment } from '@/domain/track/texturePaint'
import { supportsSceneryZones } from '@/domain/track/sceneryZones'

export const EDITOR_SURFACES = ['street', 'dirt', 'ice', 'mixed'] as const
const MIXED_SURFACE_ORDER = ['street', 'dirt', 'ice'] as const
export const EDITOR_TOOLS = [
  'draw',
  'split',
  'select',
  'insert',
  'start',
  'checkpoint',
  'paint',
  'decorate',
  'structure',
  'terrain',
  'texture',
  'zone',
  'pan',
  'tree',
  'erase',
] as const
export type EditorSurface = (typeof EDITOR_SURFACES)[number]
export type EditorTool = (typeof EDITOR_TOOLS)[number]
export function editorToolAvailable(tool: EditorTool, track: { environmentId: TrackEnvironmentId; routeKind: RouteKind }): boolean {
  if (tool === 'texture') return textureMaterialsForEnvironment(track.environmentId).length > 0
  if (tool === 'zone') return supportsSceneryZones(track.environmentId)
  if (tool === 'start') return track.routeKind !== 'point-to-point'
  return true
}

export type EditorCameraAction = 'zoom-in' | 'zoom-out' | 'fit'
  | { readonly issueIndex: number; readonly position?: Vector2 }

export const EDITOR_LIMITS = {
  closeDistance: 74,
  minimumPoints: 9,
  minimumTrackLength: 900,
  historyLimit: 50,
  drawGapScreenPixels: 27,
  pointHitScreenPixels: 40,
  segmentHitScreenPixels: 44,
  treeHitScreenPixels: 24,
  strokeSimplifyScreenPixels: 9,
  maximumControlGapScreenPixels: 120,
} as const

function pointLineDistance(
  point: Vector2,
  start: Vector2,
  end: Vector2,
): number {
  const x = end.x - start.x
  const y = end.y - start.y
  const lengthSquared = x * x + y * y
  if (lengthSquared === 0) return distance(point, start)
  const t = Math.max(
    0,
    Math.min(
      1,
      ((point.x - start.x) * x + (point.y - start.y) * y) /
        lengthSquared,
    ),
  )
  return Math.hypot(
    point.x - (start.x + x * t),
    point.y - (start.y + y * t),
  )
}

function simplifyStroke(
  points: readonly TrackPoint[],
  tolerance: number,
): readonly TrackPoint[] {
  if (points.length <= 2) return points
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last) return points
  let furthestIndex = -1
  let furthestDistance = tolerance
  for (let index = 1; index < points.length - 1; index += 1) {
    const point = points[index]
    if (!point) continue
    const candidate = pointLineDistance(point, first, last)
    if (candidate > furthestDistance) {
      furthestDistance = candidate
      furthestIndex = index
    }
  }
  if (furthestIndex < 0) return [first, last]
  const left = simplifyStroke(points.slice(0, furthestIndex + 1), tolerance)
  const right = simplifyStroke(points.slice(furthestIndex), tolerance)
  return [...left.slice(0, -1), ...right]
}

function normalizeStrokeSpacing(
  points: readonly TrackPoint[],
  maximumGap: number,
): readonly TrackPoint[] {
  const first = points[0]
  if (!first) return points
  const normalized: TrackPoint[] = [first]
  for (let index = 1; index < points.length; index += 1) {
    const start = normalized.at(-1)
    const end = points[index]
    if (!start || !end) continue
    const gap = distance(start, end)
    const divisions = Math.max(1, Math.ceil(gap / maximumGap))
    for (let step = 1; step <= divisions; step += 1) {
      const ratio = step / divisions
      normalized.push({
        x: start.x + (end.x - start.x) * ratio,
        y: start.y + (end.y - start.y) * ratio,
        surface: ratio === 1 ? end.surface : start.surface,
      })
    }
  }
  return normalized
}

export function finalizeDrawGesture(
  points: readonly TrackPoint[],
  startIndex: number,
  zoom: number,
  minimumGapWorld = 0,
): readonly TrackPoint[] {
  if (startIndex >= points.length) return points
  if (points.length < 3) return minimumGapWorld > 0 ? spaceStrokeMinimum(points, minimumGapWorld) : points
  const safeZoom = Math.max(0.01, zoom)
  const anchorIndex = Math.max(0, Math.min(points.length - 1, startIndex - 1))
  const prefix = points.slice(0, anchorIndex)
  const gesture = points.slice(anchorIndex)
  const simplified = simplifyStroke(
    gesture,
    EDITOR_LIMITS.strokeSimplifyScreenPixels / safeZoom,
  )
  const normalized = normalizeStrokeSpacing(
    simplified,
    Math.max(EDITOR_LIMITS.maximumControlGapScreenPixels / safeZoom, minimumGapWorld * 2),
  )
  return minimumGapWorld > 0
    ? [...prefix, ...spaceStrokeMinimum(normalized, minimumGapWorld)]
    : [...prefix, ...normalized]
}

function spaceStrokeMinimum(points: readonly TrackPoint[], minimumGap: number): readonly TrackPoint[] {
  const first = points[0]
  const last = points.at(-1)
  if (!first || points.length < 2) return points
  const spaced: TrackPoint[] = [first]
  for (const point of points.slice(1, -1)) {
    const previous = spaced.at(-1)
    if (previous && distance(point, previous) > minimumGap) spaced.push(point)
  }
  if (!last) return spaced
  const previous = spaced.at(-1)
  if (!previous || distance(last, previous) > minimumGap) spaced.push(last)
  else if (spaced.length > 1) spaced[spaced.length - 1] = last
  return spaced
}

export function surfaceForIndex(
  surface: EditorSurface,
  index: number,
): SurfaceId {
  if (surface !== 'mixed') return surface
  return MIXED_SURFACE_ORDER[
    ((Math.floor(index) % MIXED_SURFACE_ORDER.length) + MIXED_SURFACE_ORDER.length) %
      MIXED_SURFACE_ORDER.length
  ] ?? 'street'
}

export function appendDrawPoint(
  points: readonly TrackPoint[],
  position: Vector2,
  surface: EditorSurface,
  zoom: number,
  options?: { readonly keepLast: boolean; readonly includeEndpoint: boolean },
): readonly TrackPoint[] {
  const safeZoom = Math.max(0.01, zoom)
  const last = points.at(-1)
  const nextSurface = surfaceForIndex(surface, points.length)
  if (!last) return [{ ...position, surface: nextSurface }]
  const minimumGap = EDITOR_LIMITS.drawGapScreenPixels / safeZoom
  if (distance(position, last) <= (options?.includeEndpoint ? 0 : minimumGap)) return points

  const previous = points.at(-2)
  if (previous && !options?.keepLast && canCoalesceDrawPoint(previous, last, position, minimumGap, safeZoom)) {
    return [...points.slice(0, -1), { ...last, x: position.x, y: position.y }]
  }
  return [...points, { ...position, surface: nextSurface }]
}

function canCoalesceDrawPoint(
  previous: TrackPoint,
  last: TrackPoint,
  position: Vector2,
  minimumGap: number,
  safeZoom: number,
): boolean {
  const firstAngle = Math.atan2(last.y - previous.y, last.x - previous.x)
  const nextAngle = Math.atan2(position.y - last.y, position.x - last.x)
  return distance(previous, position) > minimumGap * 1.8 &&
    Math.abs(wrapAngleRadians(nextAngle - firstAngle)) < 0.24 &&
    pointLineDistance(last, previous, position) < 10 / safeZoom
}

export function nearestControlPoint(
  points: readonly TrackPoint[],
  target: Vector2,
  zoom: number,
): number {
  const maximum = EDITOR_LIMITS.pointHitScreenPixels / Math.max(0.01, zoom)
  let nearest = -1
  let best = maximum
  points.forEach((point, index) => {
    const candidate = distance(point, target)
    if (candidate < best) {
      best = candidate
      nearest = index
    }
  })
  return nearest
}

/** Pick the nearest authored checkpoint within a constant screen-space hit target. */
export function nearestCheckpointMarker(
  samples: readonly Vector2[],
  closed: boolean,
  ratios: readonly number[],
  target: Vector2,
  zoom: number,
): number | undefined {
  if (samples.length < 2 || !Number.isFinite(zoom) || zoom <= 0) return undefined
  const sampleCount = closed ? samples.length : samples.length - 1
  const radius = 16 / zoom
  let nearest: number | undefined
  let best = radius
  for (const ratio of ratios) {
    if (!Number.isFinite(ratio) || ratio < 0 || ratio >= 1) continue
    const point = samples[Math.min(samples.length - 1, Math.round(ratio * sampleCount))]
    if (!point) continue
    const candidate = distance(point, target)
    if (candidate <= radius && (nearest === undefined || candidate < best)) {
      nearest = ratio
      best = candidate
    }
  }
  return nearest
}

export function nearestTree(
  trees: readonly Tree[],
  target: Vector2,
  zoom: number,
): number {
  const maximum = EDITOR_LIMITS.treeHitScreenPixels / Math.max(0.01, zoom)
  let nearest = -1
  let best = maximum
  trees.forEach((tree, index) => {
    const candidate = distance(tree, target)
    if (candidate < best) {
      best = candidate
      nearest = index
    }
  })
  return nearest
}

export function nearestSegmentIndex(
  points: readonly TrackPoint[],
  target: Vector2,
  zoom: number,
): number {
  const maximum =
    EDITOR_LIMITS.segmentHitScreenPixels / Math.max(0.01, zoom)
  let nearest = -1
  let best = maximum
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index]
    const end = points[index + 1]
    if (!start || !end) continue
    const candidate = pointLineDistance(target, start, end)
    if (candidate < best) {
      best = candidate
      nearest = index
    }
  }
  return nearest
}

/** Insert a control point onto an authored segment without copying its stable ID. */
export function planPointInsertion(
  points: readonly TrackPoint[],
  segmentIndex: number,
  target: Vector2,
): { readonly index: number; readonly point: TrackPoint } | null {
  const start = points[segmentIndex]
  const end = points[segmentIndex + 1]
  if (!start || !end || ![target.x, target.y, start.x, start.y, end.x, end.y].every(Number.isFinite)) return null
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (!Number.isFinite(lengthSquared) || lengthSquared <= 1) return null
  const projection = ((target.x - start.x) * dx + (target.y - start.y) * dy) / lengthSquared
  // Finite input coordinates can still overflow during subtraction or dot products.
  if (!Number.isFinite(projection)) return null
  // Keep inserted handles away from existing endpoints.
  const ratio = Math.max(0.1, Math.min(0.9, projection))
  return {
    index: segmentIndex + 1,
    point: {
      x: start.x + ratio * dx,
      y: start.y + ratio * dy,
      surface: start.surface,
      curve: 'smooth',
      tension: 0.5,
      ...(start.structure ? { structure: start.structure } : {}),
      ...(start.decoration ? { decoration: start.decoration } : {}),
    },
  }
}

// Drift accepts short closed drafts. Race still needs its full control count.
const DRIFT_SNAP_CONTROLS = 3

export function circuitWithinSnapRange(points: readonly TrackPoint[], drift = false): boolean {
  const first = points[0]
  const last = points.at(-1)
  return points.length >= (drift ? DRIFT_SNAP_CONTROLS : EDITOR_LIMITS.minimumPoints) && Boolean(first && last && distance(first, last) < EDITOR_LIMITS.closeDistance)
}

export function normalizeClosedLoop(
  points: readonly TrackPoint[],
  drift = false,
): readonly TrackPoint[] {
  const first = points[0]
  const last = points.at(-1)
  if (
    !first ||
    !last ||
    !circuitWithinSnapRange(points, drift) ||
    (first.x === last.x && first.y === last.y)
  ) {
    return points
  }
  return [
    ...points.slice(0, -1),
    { ...last, x: first.x, y: first.y },
  ]
}

export function expandAroundBoundsCenter(
  points: readonly TrackPoint[],
  trees: readonly Tree[],
  factor: 2,
  scenery: readonly SceneryProp[] = [],
  splits: readonly RoadSplit[] = [],
): { readonly points: readonly TrackPoint[]; readonly trees: readonly Tree[]; readonly scenery: readonly SceneryProp[]; readonly splits: readonly RoadSplit[] } {
  const center = editorExpansionCenter(allEditorRoadControls(points, splits), trees, scenery)
  if (!center) return { points, trees, scenery, splits }
  const expand = <T extends Vector2>(item: T): T => ({
    ...item,
    x: center.x + (item.x - center.x) * factor,
    y: center.y + (item.y - center.y) * factor,
  })
  return {
    points: points.map(expand),
    trees: trees.map(expand),
    scenery: scenery.map(expand),
    splits: splits.length ? splits.map(split => ({ ...split, interior: split.interior.map(expand) })) : splits,
  }
}

export function allEditorRoadControls(points: readonly TrackPoint[], splits: readonly RoadSplit[]): readonly TrackPoint[] {
  return splits.length ? [...points, ...splits.flatMap(split => split.interior)] : points
}

export function editorExpansionCenter(points: readonly TrackPoint[], trees: readonly Tree[], scenery: readonly SceneryProp[]): Vector2 | undefined {
  const content = points.length || trees.length ? [...points, ...trees] : scenery
  return content.length ? boundsCenter(content) : undefined
}

export type TerrainExpansionPlan =
  | { readonly ok: true; readonly terrain: TerrainMap }
  | {
      readonly ok: false
      readonly reason: 'coordinate-bounds' | 'maximum-cells'
    }

export function planTerrainExpansionAroundBoundsCenter(
  points: readonly TrackPoint[],
  trees: readonly Tree[],
  terrain: TerrainMap,
  factor: 2,
  scenery: readonly SceneryProp[] = [],
): TerrainExpansionPlan {
  if (terrain.cells.length === 0) return { ok: true, terrain }
  const center = editorExpansionCenter(points, trees, scenery)
  if (!center) return { ok: true, terrain }
  const source = terrain
  const cellSize = source.cellSize
  const cellsByKey = new Map<string, TerrainMap['cells'][number]>()

  for (const sourceCell of source.cells) {
    const reason = expandTerrainCell(sourceCell, center, cellSize, factor, cellsByKey)
    if (reason) return { ok: false, reason }
  }

  return {
    ok: true,
    terrain: {
      cellSize: WORLD_ELEVATION.cellSize,
      cells: [...cellsByKey.values()].sort(
        (left, right) =>
          left.row - right.row || left.column - right.column,
      ),
    },
  }
}

function expandTerrainCell(
  sourceCell: TerrainMap['cells'][number],
  center: Vector2,
  cellSize: number,
  factor: number,
  cellsByKey: Map<string, TerrainMap['cells'][number]>,
): 'coordinate-bounds' | 'maximum-cells' | undefined {
  const halfCell = cellSize / 2
  const left = center.x + (sourceCell.column * cellSize - center.x) * factor
  const right =
    center.x + ((sourceCell.column + 1) * cellSize - center.x) * factor
  const top = center.y + (sourceCell.row * cellSize - center.y) * factor
  const bottom =
    center.y + ((sourceCell.row + 1) * cellSize - center.y) * factor
  const minimumColumn = Math.ceil((Math.min(left, right) - halfCell) / cellSize)
  const maximumColumn =
    Math.ceil((Math.max(left, right) - halfCell) / cellSize) - 1
  const minimumRow = Math.ceil((Math.min(top, bottom) - halfCell) / cellSize)
  const maximumRow = Math.ceil((Math.max(top, bottom) - halfCell) / cellSize) - 1

  for (let row = minimumRow; row <= maximumRow; row += 1) {
    for (let column = minimumColumn; column <= maximumColumn; column += 1) {
      if (
        column < TERRAIN_LIMITS.minimumCoordinate ||
        column > TERRAIN_LIMITS.maximumCoordinate ||
        row < TERRAIN_LIMITS.minimumCoordinate ||
        row > TERRAIN_LIMITS.maximumCoordinate
      ) {
        return 'coordinate-bounds'
      }
      const cell = { ...sourceCell, column, row }
      cellsByKey.set(terrainCellKey(cell), cell)
      if (cellsByKey.size > TERRAIN_LIMITS.maximumCells) {
        return 'maximum-cells'
      }
    }
  }
  return undefined
}

function boundsCenter(content: readonly Vector2[]): Vector2 {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const item of content) {
    minX = Math.min(minX, item.x)
    minY = Math.min(minY, item.y)
    maxX = Math.max(maxX, item.x)
    maxY = Math.max(maxY, item.y)
  }
  // This is called only with nonempty content by expansion planners.
  // Halving each finite endpoint avoids overflow when opposite extremes
  // would make (max - min) infinite, despite both coordinates being finite.
  return { x: minX / 2 + maxX / 2, y: minY / 2 + maxY / 2 }
}
