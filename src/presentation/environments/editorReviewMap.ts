import type { EditorState } from '@/domain/editor/editorState'
import type { Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { sceneryKindBelongsToEnvironment } from '@/domain/track/trackEnvironment'
import { ROAD_GEOMETRY } from '@/domain/config'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import { ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { ZONE_STAMP_SCALE, createZoneStamp, zoneSpriteRotation } from './zoneStamps'
import type { ZoneItem } from './zonePlacement'

export interface ReviewMapSource {
  readonly editor: EditorState
  readonly geometry: TrackGeometry
}

interface Bounds { left: number; right: number; top: number; bottom: number }
interface Palette { ground: string; water: string; road: string; edge: string; zone: string; tree: string; prop: string }

const PALETTES: Record<EditorState['environmentId'], Palette> = {
  grass: { ground: '#9cad83', water: '#668f9a', road: '#666c68', edge: '#d1c8ae', zone: '#385b37', tree: '#31593b', prop: '#ead8b5' },
  cityscape: { ground: '#879194', water: '#607f8c', road: '#545a5d', edge: '#c2c3ba', zone: '#385654', tree: '#36564b', prop: '#d7c9ad' },
  desert: { ground: '#c9a574', water: '#668d96', road: '#716457', edge: '#ead1a3', zone: '#855d37', tree: '#527449', prop: '#f0d7a9' },
  'kids-room': { ground: '#a9a9b9', water: '#6d98b0', road: '#6d7182', edge: '#d8d0dd', zone: '#675a80', tree: '#57765d', prop: '#f0c797' },
}
const SLICE = 64
const STAMPS_PER_SLICE = 12
const WORLD_PADDING = 38
const HALF = 0.5
const ROAD_EDGE_WIDTH = ROAD_GEOMETRY.edgeWidth
const ROAD_WIDTH = ROAD_GEOMETRY.surfaceWidth
const ROAD_POINT_MARGIN = ROAD_GEOMETRY.edgeWidth * HALF
const TREE_EXTENT = 48
const ZONE_FIT_WIDTH = 680
const ZONE_FIT_HEIGHT = 340
const WATER_MIN_POINTS = 3
const EMPTY_WORLD_HALF = 100
const ZONE_HINT_ALPHA = 0.055
const ZONE_HINT_DENSITY_SCALE = 1000
const MIN_DOT_PIXELS = 1.1
const MIN_DOT_RADIUS_RATIO = 0.16
const TREE_DOT_RADIUS = 30
const PROP_DOT_RADIUS = 22
const TREE_ALPHA = 0.76
const PROP_ALPHA = 0.92
const FOCUS_RING_RADIUS = 18
const FOCUS_OUTER_WIDTH = 8
const FOCUS_INNER_WIDTH = 4
const FULL_TURN = Math.PI + Math.PI
const MIN_PATH_POINTS = 2
const CHECKS_PER_SLICE = 512
const ROAD_DASH_LENGTH = 18
const ROAD_DASH_GAP = 24
const ROAD_DASH = [ROAD_DASH_LENGTH, ROAD_DASH_GAP]
const ROAD_CENTERLINE_WIDTH = 2

function include(bounds: Bounds, point: Vector2, radius = 0): void {
  bounds.left = Math.min(bounds.left, point.x - radius)
  bounds.right = Math.max(bounds.right, point.x + radius)
  bounds.top = Math.min(bounds.top, point.y - radius)
  bounds.bottom = Math.max(bounds.bottom, point.y + radius)
}

function allPaths(geometry: TrackGeometry) {
  return [geometry.path, ...(geometry.path.splits ?? []).map(split => split.path)]
}

function* authoredMarkers(editor: EditorState) {
  yield* editor.trees
  for (const prop of editor.scenery) {
    if (sceneryKindBelongsToEnvironment(prop.kind, editor.environmentId)) yield prop
  }
}

function* includeMarkers(bounds: Bounds, editor: EditorState) {
  let checked = 0
  for (const marker of authoredMarkers(editor)) {
    const radius = 'kind' in marker ? ROAD_POINT_MARGIN : TREE_EXTENT
    include(bounds, marker, radius * (marker.scale ?? 1))
    if (++checked % CHECKS_PER_SLICE === 0) yield
  }
}

function* worldBounds(source: ReviewMapSource, items: readonly ZoneItem[]): Generator<void, Bounds, void> {
  const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
  let checked = 0
  for (const path of allPaths(source.geometry)) for (const point of path.points) {
    include(bounds, point, ROAD_POINT_MARGIN)
    if (++checked % CHECKS_PER_SLICE === 0) yield
  }
  for (const cell of activeSceneryZones(source.editor)) {
    const x = (cell.x + HALF) * ZONE_CELL_SIZE, y = (cell.y + HALF) * ZONE_CELL_SIZE
    include(bounds, { x, y }, ZONE_CELL_SIZE * HALF)
    if (++checked % CHECKS_PER_SLICE === 0) yield
  }
  for (const item of items) {
    include(bounds, item, item.size * ZONE_STAMP_SCALE * HALF)
    if (++checked % CHECKS_PER_SLICE === 0) yield
  }
  yield* includeMarkers(bounds, source.editor)
  if (!Number.isFinite(bounds.left)) return { left: -EMPTY_WORLD_HALF, right: EMPTY_WORLD_HALF, top: -EMPTY_WORLD_HALF, bottom: EMPTY_WORLD_HALF }
  return { left: bounds.left - WORLD_PADDING, right: bounds.right + WORLD_PADDING, top: bounds.top - WORLD_PADDING, bottom: bounds.bottom + WORLD_PADDING }
}

function viewport(bounds: Bounds, canvas: HTMLCanvasElement, focus?: Vector2) {
  const width = focus ? ZONE_FIT_WIDTH : Math.max(1, bounds.right - bounds.left)
  const height = focus ? ZONE_FIT_HEIGHT : Math.max(1, bounds.bottom - bounds.top)
  const centerX = focus?.x ?? (bounds.left + bounds.right) * HALF
  const centerY = focus?.y ?? (bounds.top + bounds.bottom) * HALF
  const scale = Math.min(canvas.width / width, canvas.height / height)
  return { scale, x: canvas.width * HALF - centerX * scale, y: canvas.height * HALF - centerY * scale, width: canvas.width, height: canvas.height }
}

function visible(point: Vector2, radius: number, transform: ReturnType<typeof viewport>): boolean {
  const x = transform.x + point.x * transform.scale
  const y = transform.y + point.y * transform.scale
  const reach = radius * transform.scale
  return x + reach >= 0 && x - reach <= transform.width && y + reach >= 0 && y - reach <= transform.height
}

function paintTerrain(context: CanvasRenderingContext2D, source: ReviewMapSource, transform: ReturnType<typeof viewport>, palette: Palette): void {
  context.save()
  context.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y)
  for (const contour of source.geometry.path.terrainSurface.contours) {
    if (contour.kind !== 'water' || contour.points.length < WATER_MIN_POINTS) continue
    const first = contour.points[0]
    if (!first) continue
    context.beginPath()
    context.moveTo(first.x, first.y)
    for (const point of contour.points.slice(1)) context.lineTo(point.x, point.y)
    context.closePath()
    context.fillStyle = palette.water
    context.fill()
  }
  context.restore()
}

function* paintCellHints(context: CanvasRenderingContext2D, source: ReviewMapSource, transform: ReturnType<typeof viewport>, palette: Palette): Generator<void, void, void> {
  const cells = activeSceneryZones(source.editor)
  context.save()
  context.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y)
  context.fillStyle = palette.zone
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index]
    if (!cell) continue
    const center = { x: (cell.x + HALF) * ZONE_CELL_SIZE, y: (cell.y + HALF) * ZONE_CELL_SIZE }
    if (!visible(center, ZONE_CELL_SIZE * HALF, transform)) {
      if ((index + 1) % CHECKS_PER_SLICE === 0) yield
      continue
    }
    context.globalAlpha = ZONE_HINT_ALPHA + cell.density / ZONE_HINT_DENSITY_SCALE
    context.fillRect(cell.x * ZONE_CELL_SIZE, cell.y * ZONE_CELL_SIZE, ZONE_CELL_SIZE, ZONE_CELL_SIZE)
    if ((index + 1) % CHECKS_PER_SLICE === 0) yield
  }
  context.restore()
}

function paintRoads(context: CanvasRenderingContext2D, source: ReviewMapSource, transform: ReturnType<typeof viewport>, palette: Palette): void {
  context.save()
  context.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y)
  for (const path of allPaths(source.geometry)) {
    if (path.points.length < MIN_PATH_POINTS) continue
    const first = path.points[0]
    if (!first) continue
    context.beginPath()
    context.moveTo(first.x, first.y)
    for (const point of path.points.slice(1)) context.lineTo(point.x, point.y)
    if (path.closed) context.closePath()
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.strokeStyle = palette.edge
    context.lineWidth = ROAD_EDGE_WIDTH
    context.stroke()
    context.strokeStyle = palette.road
    context.lineWidth = ROAD_WIDTH
    context.stroke()
    context.setLineDash(ROAD_DASH)
    context.globalAlpha = 0.24
    context.strokeStyle = palette.edge
    context.lineWidth = ROAD_CENTERLINE_WIDTH / transform.scale
    context.stroke()
    context.setLineDash([])
    context.globalAlpha = 1
  }
  context.restore()
}

function* paintItems(context: CanvasRenderingContext2D, items: readonly ZoneItem[], transform: ReturnType<typeof viewport>): Generator<void, void, void> {
  context.save()
  context.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y)
  let stamps = 0
  for (const [index, item] of items.entries()) {
    if ((index + 1) % SLICE === 0) yield
    const size = item.size * ZONE_STAMP_SCALE
    if (!visible(item, size * HALF, transform)) continue
    if (size * transform.scale < MIN_DOT_PIXELS) {
      context.fillStyle = '#455a43'
      context.globalAlpha = 0.56
      context.beginPath()
      context.arc(item.x, item.y, Math.max(MIN_DOT_PIXELS / transform.scale, size * MIN_DOT_RADIUS_RATIO), 0, FULL_TURN)
      context.fill()
    } else {
      if (++stamps % STAMPS_PER_SLICE === 0) yield
      context.globalAlpha = 1
      const stamp = createZoneStamp(item, false, 0)
      context.save()
      context.translate(item.x, item.y)
      context.rotate(zoneSpriteRotation(item))
      context.drawImage(stamp, -size * HALF, -size * HALF, size, size)
      context.restore()
    }
  }
  context.restore()
}

function* paintTreesAndProps(context: CanvasRenderingContext2D, source: ReviewMapSource, transform: ReturnType<typeof viewport>, palette: Palette): Generator<void, void, void> {
  context.save()
  context.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y)
  let count = 0
  for (const marker of authoredMarkers(source.editor)) {
    if (++count % SLICE === 0) yield
    const prop = 'kind' in marker
    const radius = (prop ? PROP_DOT_RADIUS : TREE_DOT_RADIUS) * (marker.scale ?? 1)
    if (!visible(marker, radius, transform)) continue
    context.fillStyle = prop ? palette.prop : palette.tree
    context.globalAlpha = prop ? PROP_ALPHA : TREE_ALPHA
    context.beginPath()
    context.arc(marker.x, marker.y, radius, 0, FULL_TURN)
    context.fill()
  }
  context.restore()
}

function paintFocus(context: CanvasRenderingContext2D, focus: Vector2, transform: ReturnType<typeof viewport>): void {
  const x = transform.x + focus.x * transform.scale, y = transform.y + focus.y * transform.scale
  context.save()
  context.strokeStyle = '#fff7e8'
  context.lineWidth = FOCUS_OUTER_WIDTH
  context.beginPath()
  context.arc(x, y, FOCUS_RING_RADIUS, 0, FULL_TURN)
  context.stroke()
  context.strokeStyle = '#f28a34'
  context.lineWidth = FOCUS_INNER_WIDTH
  context.beginPath()
  context.arc(x, y, FOCUS_RING_RADIUS, 0, FULL_TURN)
  context.stroke()
  context.restore()
}

export function* paintReviewMap(canvas: HTMLCanvasElement, source: ReviewMapSource, items: readonly ZoneItem[], focus?: Vector2): Generator<void, void, void> {
  const context = canvas.getContext('2d')
  if (!context) return
  const palette = PALETTES[source.editor.environmentId]
  const bounds = focus ? { left: 0, right: 0, top: 0, bottom: 0 } : yield* worldBounds(source, items)
  const transform = viewport(bounds, canvas, focus)
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.fillStyle = palette.ground
  context.fillRect(0, 0, canvas.width, canvas.height)
  paintTerrain(context, source, transform, palette)
  yield* paintCellHints(context, source, transform, palette)
  paintRoads(context, source, transform, palette)
  yield* paintItems(context, items, transform)
  yield* paintTreesAndProps(context, source, transform, palette)
  if (focus) paintFocus(context, focus, transform)
}
