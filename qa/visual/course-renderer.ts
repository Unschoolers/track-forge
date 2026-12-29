import { parseTrackImport } from '@/application/library/trackImport'
import type { LightingMode, Track, Vector2 } from '@/domain/model'
import { type WeatherId, weatherDefinition } from '@/domain/race/weather'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { sceneryRotation, sceneryScale, TREE_SIZE } from '@/domain/track/sceneryTransform'
import { PAINT_TILE_SIZE } from '@/domain/track/texturePaint'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { buildTrackGeometry, type TrackGeometry } from '@/domain/track/trackGeometry'
import { groundFrame } from '@/presentation/environments/daylightArt'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { createGroundPaintTile } from '@/presentation/environments/groundPaintLayer'
import {
  GROUND_TILE_SIZE, groundViewportBounds, type GroundViewport, visibleGroundTilesForViewport,
} from '@/presentation/environments/groundTexture'
import { getTrackEnvironment } from '@/presentation/environments'
import { createArtCanvas, getSnowGroundArt, loadEnvironmentBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { type BakeableBitmapTiles, createRaceBitmapLayers } from '@/presentation/environments/meadowBitmapTiles'
import {
  getSceneryBitmap, loadSceneryBitmapArt, raceTreeSpriteKind,
} from '@/presentation/environments/sceneryBitmapArt'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'
import { paintSnowGroundTile } from '@/presentation/environments/snowGround'
import { paintWetGround } from '@/presentation/environments/wetGroundArt'
import { createFlyoverZones } from '@/presentation/environments/zonePresentation'
import { buildRoadDecorations } from '@/presentation/roadDecorations'

const LONG_EDGE_PIXELS = 1_920
const WORLD_MARGIN = 140
const TWO = 2
const FULL_CIRCLE = Math.PI * TWO
const HALF = .5
const HEX_RADIX = 16
const RGB_HEX_WIDTH = 6

type CourseBounds = { left: number; top: number; right: number; bottom: number }

function includeBounds(bounds: CourseBounds, x: number, y: number, size = 0): void {
  bounds.left = Math.min(bounds.left, x)
  bounds.top = Math.min(bounds.top, y)
  bounds.right = Math.max(bounds.right, x + size)
  bounds.bottom = Math.max(bounds.bottom, y + size)
}

function courseView(track: Track, geometry: TrackGeometry): GroundViewport {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  for (const { x, y } of geometry.path.points) includeBounds(bounds, x, y)
  for (const { x, y } of track.trees) includeBounds(bounds, x, y)
  for (const { x, y } of track.scenery ?? []) includeBounds(bounds, x, y)
  for (const { column, row } of track.terrain.cells) {
    const size = track.terrain.cellSize
    includeBounds(bounds, column * size, row * size, size)
  }
  for (const { x, y } of activeSceneryZones(track)) includeBounds(bounds, x * ZONE_CELL_SIZE, y * ZONE_CELL_SIZE, ZONE_CELL_SIZE)
  for (const { x, y } of activeTexturePaint(track)) includeBounds(bounds, x * PAINT_TILE_SIZE, y * PAINT_TILE_SIZE, PAINT_TILE_SIZE)

  const width = bounds.right - bounds.left + WORLD_MARGIN * TWO
  const height = bounds.bottom - bounds.top + WORLD_MARGIN * TWO
  const zoom = LONG_EDGE_PIXELS / Math.max(width, height)
  return {
    centerX: (bounds.left + bounds.right) * HALF, centerY: (bounds.top + bounds.bottom) * HALF,
    width: Math.ceil(width * zoom), height: Math.ceil(height * zoom), zoom, rotation: 0,
  }
}

type CourseStyle = {
  readonly environment: ReturnType<typeof normalizeTrackEnvironmentId>
  readonly lighting: LightingMode
  readonly night: boolean
  readonly surface: ReturnType<typeof weatherDefinition>['surfaceWeathering']
}

function drawGround(context: CanvasRenderingContext2D, view: GroundViewport, track: Track, style: CourseStyle): void {
  const tiles = visibleGroundTilesForViewport(view)
  if (!tiles.length) throw new Error('The synthetic course exceeds the overview ground budget')
  const { environment, night, surface } = style
  if (surface === 'snow') {
    const snow = getSnowGroundArt(night)
    for (const tile of tiles) paintSnowGroundTile(context, snow, tile)
    return
  }

  const wet = surface === 'wet'
  for (const tile of tiles) {
    const variant = groundFrame(tile, night)
    const left = tile.x * GROUND_TILE_SIZE
    const top = tile.y * GROUND_TILE_SIZE
    const image = getEnvironmentTileImage(environment, variant, night)
    context.drawImage(image, left - GRASS_TILE_PADDING, top - GRASS_TILE_PADDING)
    if (wet) paintWetGround(context, { environment, variant, night, left, top })
  }
  const paint = activeTexturePaint(track)
  for (const chunk of paint) {
    const tile = createGroundPaintTile({ chunk, paint, night, wet, environment })
    context.drawImage(tile.canvas, chunk.x * PAINT_TILE_SIZE, chunk.y * PAINT_TILE_SIZE, PAINT_TILE_SIZE, PAINT_TILE_SIZE)
  }
}

function drawTiles(context: CanvasRenderingContext2D, layer: BakeableBitmapTiles | undefined): void {
  if (!layer) return
  // A full course overview uses every indexed tile instead of the live camera budget.
  for (const tile of layer.all()) {
    const canvas = layer.bake(tile, GROUND_TILE_SIZE)
    context.drawImage(canvas, tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE)
  }
}

function color(value: number): string {
  return `#${value.toString(HEX_RADIX).padStart(RGB_HEX_WIDTH, '0')}`
}

function tracePolygon(context: CanvasRenderingContext2D, points: readonly Vector2[]): void {
  const start = points[0]
  if (!start) return
  context.moveTo(start.x, start.y)
  for (const point of points.slice(1)) context.lineTo(point.x, point.y)
  context.closePath()
}

function drawDecorations(context: CanvasRenderingContext2D, track: Track, geometry: TrackGeometry, night: boolean): number {
  const marks = buildRoadDecorations(geometry, track.points, night)
  context.save()
  for (const { polygons } of marks) {
    for (const polygon of polygons) {
      context.fillStyle = color(polygon.color)
      context.globalAlpha = polygon.alpha
      context.beginPath()
      tracePolygon(context, polygon.points)
      context.fill()
    }
  }
  context.restore()
  return marks.length
}

function drawProps(context: CanvasRenderingContext2D, track: Track, view: GroundViewport, style: CourseStyle): number {
  const { primitives, sprites } = buildSceneryRenderPlan(style.environment, track.scenery ?? [], style.lighting, {
    bounds: groundViewportBounds(view), includeRoofShadows: true,
  })
  context.save()
  for (const primitive of primitives) {
    context.fillStyle = color(primitive.color)
    context.globalAlpha = primitive.alpha ?? 1
    context.beginPath()
    if (primitive.kind === 'ellipse') {
      context.ellipse(primitive.x, primitive.y, primitive.radiusX, primitive.radiusY, primitive.rotation ?? 0, 0, FULL_CIRCLE)
    } else {
      tracePolygon(context, primitive.points)
    }
    context.fill()
  }
  context.restore()
  for (const sprite of sprites) {
    context.save()
    context.translate(sprite.x, sprite.y)
    if (!sprite.upright) context.rotate(sprite.rotation)
    if (sprite.mirrored) context.scale(-1, 1)
    const half = sprite.size * HALF
    context.drawImage(sprite.image, -half, -half, sprite.size, sprite.size)
    context.restore()
  }
  return sprites.length
}

function drawTrees(context: CanvasRenderingContext2D, track: Track, night: boolean): void {
  for (const tree of track.trees) {
    const image = getSceneryBitmap(raceTreeSpriteKind(tree), night)
    if (!image) throw new Error('Missing tree artwork')
    const size = TREE_SIZE * sceneryScale(tree)
    const half = size * HALF
    context.save()
    context.translate(tree.x, tree.y)
    context.rotate(sceneryRotation(tree))
    context.drawImage(image, -half, -half, size, size)
    context.restore()
  }
}

function drawCourse(track: Track, style: CourseStyle) {
  const { environment, lighting, night, surface } = style
  const geometry = buildTrackGeometry(track)
  const view = courseView(track, geometry)
  const { canvas, context } = createArtCanvas(view.width, view.height)
  const layers = createRaceBitmapLayers(geometry, night, environment, surface, activeSceneryZones(track))
  if (!layers) throw new Error(`Missing bitmap layers for ${environment}`)
  context.fillStyle = getTrackEnvironment(environment)[lighting].raceGround
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.translate(view.width * HALF, view.height * HALF)
  context.scale(view.zoom, view.zoom)
  context.translate(-view.centerX, -view.centerY)
  drawGround(context, view, track, style)
  drawTiles(context, layers.terrain)
  drawTiles(context, layers.road)
  const decorations = drawDecorations(context, track, geometry, night)
  createFlyoverZones(track, geometry, night)?.(context, view)
  const propBitmaps = drawProps(context, track, view, style)
  drawTrees(context, track, night)
  drawTiles(context, layers.bridgeApproach)
  drawTiles(context, layers.bridgeDeck)
  drawTiles(context, layers.bridgeWalls)
  return { canvas, decorations, propBitmaps, view }
}

async function renderReviewCourse(candidate: unknown, lighting: LightingMode, weather: WeatherId) {
  const started = performance.now()
  const imported = parseTrackImport(JSON.stringify(candidate))
  if (!imported.ok) throw new Error(imported.message)
  const { track } = imported
  await Promise.all([loadEnvironmentBitmapArt(), loadSceneryBitmapArt()])
  const environment = normalizeTrackEnvironmentId(track.environmentId)
  const surface = weatherDefinition(weather).surfaceWeathering
  const { canvas, decorations, propBitmaps, view } = drawCourse(track, { environment, lighting, night: lighting === 'night', surface })
  return { png: canvas.toDataURL('image/png'), environment, surface, lighting, weather,
    width: canvas.width, height: canvas.height, view, decorations, propBitmaps, renderMs: Math.round(performance.now() - started) }
}

Object.assign(window, { renderReviewCourse })
