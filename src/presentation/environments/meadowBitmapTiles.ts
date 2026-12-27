import { lightSurface } from './daylightArt'
import { fillRoadPolygon, paintRoadShoulders, shoulderLandClip } from './roadShoulder'
import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import type { SurfaceId, Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { GROUND_TILE_SIZE, groundViewportBounds, visibleGroundTiles, type GroundTile, type GroundViewport, type WorldBounds } from './groundTexture'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from './roadRibbonQuads'
import { createArtCanvas, getEnvironmentBitmapArt, getSnowGroundArt, type EnvironmentBitmapArt } from './meadowBitmapArt'
import { buildTerrainComponents, mapTerrainComponent, tileTerrainComponent, type TerrainTriangle } from '@/phaser/rendering/terrainTopology'
import { buildTerrainPresentation, type TerrainPrimitive, type RegionalTerrainMeshCache } from '@/phaser/rendering/terrainMesh'
import { paintHarborOilSlicks } from './harborOilSlicks'
import { roadTextureRepeat } from './roadTextureVariants'
import { buildBridgePresentation, bridgeRenderPasses, type BridgePrimitive } from '@/phaser/rendering/bridgeRenderer'
import { projectSunShadow, terrainRoadShadowAlpha, type TrackShadowMode } from '@/phaser/rendering/lighting'
import { roadColorsForEnvironment } from './roadMaterials'
import { environmentRoadStrokes } from './environmentRoadStrokes'
import { roadGradeLight } from './roadGradeTreatment'
import { bridgePaintCommands, paintBridgeCanvas } from './bridgeMaterials'
import { elevationLevelForHeight, elevationMaterialForLevel, groupElevationFaces } from './elevationMaterials'
import { paintSnowGroundTile } from './snowGround'
import { HILL_FIELD_PADDING, HILL_FIELD_STEP, hillMaterialWeights, smoothHillField } from './hillMaterialField'

export const BITMAP_TILE_LIMIT = 48
const TILE = GROUND_TILE_SIZE
const RACE_ROAD_PADDING = 32
const VERGE_PADDING = 16
const MIN_ROAD_ZOOM = .18
const keyFor = (tile: Pick<GroundTile, 'x' | 'y'>) => `${tile.x}:${tile.y}`

export interface BitmapTiles {
  visible(view: GroundViewport, bounds?: WorldBounds): readonly GroundTile[]
  image(tile: GroundTile): HTMLCanvasElement
  /** Coarse terrain may need several bounded frames before its image is complete. */
  isPrepared?(tile: GroundTile): boolean
  /** Exact painter input identity, available for static terrain tile reconciliation. */
  tileContentKey?(key: string): string | undefined
}

export interface BakeableBitmapTiles extends BitmapTiles {
  all(): readonly GroundTile[]
  bake(tile: GroundTile, resolution: number): HTMLCanvasElement
}

export const MAX_COARSE_TERRAIN_FACTOR = 1 << 20
export const COARSE_SOURCE_TILES_PER_FRAME = 64

export function terrainZoomBand(view: GroundViewport): number {
  const zoom = Math.min(view.zoom, view.minimumZoom ?? view.zoom)
  if (!Number.isFinite(zoom) || zoom <= 0) return 0
  return Math.max(0, Math.ceil(Math.log2(0.18 / zoom)))
}

/** Downsample editor terrain into larger world tiles once the detailed tile
 * window exceeds its fixed budget. The output remains one 256px canvas per
 * coarse tile; source canvases are baked temporarily at matching low density. */
export class CoarseTerrainBitmapTiles implements BakeableBitmapTiles {
  private readonly cache = new Map<string, ReturnType<typeof createArtCanvas>>()
  private content = new Map<string, string>()
  private readonly sourceGroups = new Map<string, readonly GroundTile[]>()
  private readonly progress = new Map<string, number>()

  constructor(private readonly source: BakeableBitmapTiles, private readonly limit: number) {}

  all(): readonly GroundTile[] { return this.source.all() }

  visible(view: GroundViewport, bounds = groundViewportBounds(view)): readonly GroundTile[] {
    if (this.limit <= 0) return []
    const sourceTiles = this.source.all()
    const intersects = (tile: GroundTile): boolean => {
      const left = tile.x * TILE, top = tile.y * TILE
      return left + TILE >= bounds.left && left <= bounds.right && top + TILE >= bounds.top && top <= bounds.bottom
    }
    const inView = sourceTiles.filter(intersects)
    if (inView.length === 0) { this.content = new Map(); return [] }
    let factor = Math.min(MAX_COARSE_TERRAIN_FACTOR, 2 ** terrainZoomBand(view))
    let grouped = group(inView, factor)
    while (grouped.size > this.limit && factor < MAX_COARSE_TERRAIN_FACTOR) {
      factor = Math.min(MAX_COARSE_TERRAIN_FACTOR, factor * 2)
      grouped = group(inView, factor)
    }
    if (grouped.size > this.limit) return []
    const size = TILE * factor
    const result = [...grouped.keys()].map(key => {
      const [x, y] = key.split(':').map(Number)
      if (x === undefined || y === undefined) throw new Error('Invalid coarse terrain tile key')
      return { x, y, variant: 0, worldSize: size }
    })
    const visibleKeys = new Set(grouped.keys())
    const completeGroups = group(sourceTiles, factor)
    const cacheLimit = Math.max(1, this.limit * 3 + 16)
    for (const [key, tiles] of completeGroups) {
      if (!visibleKeys.has(key)) continue
      const coarse = coarseKey(key, size)
      this.content.delete(coarse)
      this.content.set(coarse, tiles.map(tile => this.source.tileContentKey?.(keyFor(tile)) ?? keyFor(tile)).join('|'))
      this.sourceGroups.delete(coarse)
      this.sourceGroups.set(coarse, tiles)
      while (this.sourceGroups.size > cacheLimit) {
        const oldest = this.sourceGroups.keys().next().value
        if (oldest === undefined) break
        this.sourceGroups.delete(oldest)
        this.content.delete(oldest)
      }
    }
    return result
  }

  tileContentKey(key: string): string | undefined { return this.content.get(key) ?? this.source.tileContentKey?.(key) }

  isPrepared(tile: GroundTile): boolean {
    return !this.progress.has(coarseKey(`${tile.x}:${tile.y}`, tile.worldSize ?? TILE))
  }

  image(tile: GroundTile): HTMLCanvasElement {
    const size = tile.worldSize ?? TILE
    const key = coarseKey(`${tile.x}:${tile.y}`, size)
    let canvas = this.cache.get(key)
    if (canvas) {
      this.cache.delete(key)
      this.cache.set(key, canvas)
    } else {
      canvas = createArtCanvas(TILE)
      this.cache.set(key, canvas)
      this.progress.set(key, 0)
    }
    const factor = Math.max(1, Math.round(size / TILE))
    const pixels = Math.max(1, Math.floor(TILE / factor))
    const sourceTiles = this.sourceGroups.get(key)
    if (!sourceTiles) throw new Error(`Missing coarse terrain source group: ${key}`)
    const start = this.progress.get(key)
    if (start !== undefined) {
      const end = Math.min(sourceTiles.length, start + COARSE_SOURCE_TILES_PER_FRAME)
      for (let index = start; index < end; index++) {
        const sourceTile = sourceTiles[index]
        if (!sourceTile) continue
        const x = sourceTile.x - tile.x * factor
        const y = sourceTile.y - tile.y * factor
        const image = this.source.bake(sourceTile, pixels)
        canvas.context.drawImage(image, x * TILE / factor, y * TILE / factor, TILE / factor, TILE / factor)
      }
      if (end >= sourceTiles.length) this.progress.delete(key)
      else this.progress.set(key, end)
    }
    if (this.cache.size > this.limit) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) {
        this.cache.delete(oldest)
        this.progress.delete(oldest)
      }
    }
    return canvas.canvas
  }

  bake(tile: GroundTile, resolution: number): HTMLCanvasElement {
    if (resolution === TILE) return this.image(tile)
    throw new RangeError('Coarse terrain tiles only bake at their fixed atlas size')
  }
}

function group(tiles: readonly GroundTile[], factor: number): Map<string, GroundTile[]> {
  const result = new Map<string, GroundTile[]>()
  for (const tile of tiles) {
    const key = `${Math.floor(tile.x / factor)}:${Math.floor(tile.y / factor)}`
    const existing = result.get(key)
    if (existing) existing.push(tile)
    else result.set(key, [tile])
  }
  return result
}

function coarseKey(key: string, size: number): string { return `${key}:${size}` }

function appendBitmapIndexItem<T>(index: Map<string, T[]>, key: string, item: T): void {
  const entries = index.get(key)
  if (entries) entries.push(item)
  else index.set(key, [item])
}

/** Index static geometry into world tiles; each short quad or bank segment
 * belongs only to the tiles it intersects. Preserve original paint order. */
export function indexBitmapItems<T>(items: readonly T[], points: (item: T) => readonly Vector2[], padding = 0): Map<string, T[]> {
  const index = new Map<string, T[]>()
  for (const item of items) {
    const vertices = points(item)
    if (!vertices.length) continue
    const left = Math.floor((Math.min(...vertices.map(p => p.x)) - padding) / TILE)
    const right = Math.floor((Math.max(...vertices.map(p => p.x)) + padding) / TILE)
    const top = Math.floor((Math.min(...vertices.map(p => p.y)) - padding) / TILE)
    const bottom = Math.floor((Math.max(...vertices.map(p => p.y)) + padding) / TILE)
    if (![left, right, top, bottom].every(Number.isSafeInteger) ||
      (right - left + 1) * (bottom - top + 1) > 64) {
      throw new Error('Invalid or oversized Meadow material primitive')
    }
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        appendBitmapIndexItem(index, keyFor({ x, y }), item)
      }
    }
  }
  return index
}

class CachedBitmapTiles<T> implements BakeableBitmapTiles {
  private readonly cache = new Map<string, HTMLCanvasElement>()

  constructor(private readonly index: ReadonlyMap<string, readonly T[]>,
    private readonly paint: (context: CanvasRenderingContext2D, items: readonly T[], tile: GroundTile) => void,
    private readonly limit: number = BITMAP_TILE_LIMIT,
    private readonly minimumZoom = 0.18,
    private readonly painterKey: string | ((key: string) => string) = '') {}

  tileContentKey(key: string): string | undefined {
    const items = this.index.get(key)
    if (!items) return undefined
    const painter = typeof this.painterKey === 'string' ? this.painterKey : this.painterKey(key)
    return `${painter}:${JSON.stringify(items)}`
  }

  all(): readonly GroundTile[] {
    return Array.from(this.index.keys(), key => {
      const [x, y] = key.split(':').map(Number)
      if (x === undefined || y === undefined || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
        throw new Error('Invalid bitmap tile index')
      }
      return { x, y, variant: 0 }
    })
  }

  visible(view: GroundViewport, bounds = groundViewportBounds(view)): readonly GroundTile[] {
    // Preserve the inexpensive vector overview at extreme zooms. Texture
    // budget is independent of world size and never grows with track length.
    if (Math.min(view.zoom, view.minimumZoom ?? view.zoom) < this.minimumZoom) return []
    const tiles = visibleGroundTiles(bounds, 768).filter(tile => this.index.has(keyFor(tile)))
    return tiles.length <= this.limit ? tiles : []
  }

  image(tile: GroundTile): HTMLCanvasElement {
    const key = keyFor(tile)
    const cached = this.cache.get(key)
    if (cached) {
      this.cache.delete(key)
      this.cache.set(key, cached)
      return cached
    }
    const canvas = this.bake(tile, TILE)
    this.cache.set(key, canvas)
    if (this.cache.size > this.limit) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
    return canvas
  }

  /** Race atlas pages are painted once at their final pixel density, without
   * retaining a second cache of high-resolution source canvases. */
  bake(tile: GroundTile, resolution: number): HTMLCanvasElement {
    const items = this.index.get(keyFor(tile))
    if (!items) throw new Error('No Meadow bitmap geometry for tile')
    if (!Number.isSafeInteger(resolution) || resolution < 1) throw new RangeError('Invalid bitmap resolution')
    const { canvas, context } = createArtCanvas(resolution)
    context.imageSmoothingQuality = 'high'
    context.scale(resolution / TILE, resolution / TILE)
    context.translate(-tile.x * TILE, -tile.y * TILE)
    this.paint(context, items, tile)
    return canvas
  }
}

/** Tile x is across the road; tile y follows the local tangent. Longitudinal
 * phase depends on canonical path distance, not a world chunk or camera. */
export function roadBitmapTransform(quad: RoadRibbonQuad, repeat: number, size: number, variants = 1): DOMMatrix2DInit | undefined {
  const dx = quad.to.x - quad.from.x
  const dy = quad.to.y - quad.from.y
  const length = Math.hypot(dx, dy)
  if (!(length > 0.001)) return undefined
  const tx = dx / length, ty = dy / length
  const nx = -ty, ny = tx
  const width = ROAD_GEOMETRY.surfaceWidth
  const stripLength = repeat * variants
  const phase = ((quad.from.distance % stripLength) + stripLength) % stripLength
  return {
    a: nx * width / size, b: ny * width / size,
    c: tx * repeat / size, d: ty * repeat / size,
    e: quad.from.x - nx * width / 2 - tx * phase,
    f: quad.from.y - ny * width / 2 - ty * phase,
  }
}

function repeatPattern(context: CanvasRenderingContext2D, source: HTMLCanvasElement): CanvasPattern {
  const pattern = context.createPattern(source, 'repeat')
  if (!pattern) throw new Error('Could not create a repeating Meadow material')
  return pattern
}

/** Ordinary and elevated roads deliberately use the identical bitmap
 * swatches, width, variation count and canonical longitudinal phase. */
function roadPatternPainter(context: CanvasRenderingContext2D, art: EnvironmentBitmapArt, repeat: number, night: boolean): (quad: RoadRibbonQuad) => void {
  const patterns: Record<SurfaceId, CanvasPattern> = {
    street: repeatPattern(context, art.road.street),
    dirt: repeatPattern(context, art.road.dirt),
    ice: repeatPattern(context, art.road.ice),
  }
  return quad => {
    const source = art.road[quad.surface]
    const transform = roadBitmapTransform(quad, repeat, source.width, source.height / source.width)
    if (!transform) return
    const pattern = patterns[quad.surface]
    pattern.setTransform(transform)
    context.fillStyle = pattern
    fillRoadPolygon(context, quad.road)
    const { color, alpha } = roadGradeLight(quad.grade, quad.from, quad.to, night)
    if (alpha > 0) {
      context.fillStyle = `rgba(${color >> 16},${(color >> 8) & 255},${color & 255},${alpha})`
      fillRoadPolygon(context, quad.road)
    }
    const shadow = terrainRoadShadowAlpha(quad.terrainShadow ?? 0, night)
    if (shadow > 0) {
      context.fillStyle = `rgba(8,18,13,${shadow})`
      fillRoadPolygon(context, quad.road)
    }
  }
}

interface RacePaintTheme {
  readonly snow?: boolean
  readonly environment: TrackEnvironmentId
  readonly night: boolean
}

function roadBaseColor(quad: RoadRibbonQuad, theme: RacePaintTheme, pass: 'edge' | 'road'): string {
  const spec = roadColorsForEnvironment(quad.surface, theme.environment)
  if (pass === 'edge') return theme.night ? spec.nightEdge : spec.edge
  return theme.night ? spec.nightRoad : spec.road
}

function paintThemedRoadBase(context: CanvasRenderingContext2D, items: readonly RoadRibbonQuad[], geometry: TrackGeometry, theme: RacePaintTheme): void {
  for (const pass of ['edge', 'road'] as const) for (const quad of items) {
    context.fillStyle = roadBaseColor(quad, theme, pass)
    fillRoadPolygon(context, quad[pass])
  }
  const loopLength = geometry.path.closed ? geometry.path.totalLength : undefined
  for (const quad of items) for (const stroke of environmentRoadStrokes(theme.environment, quad.surface, quad.from, { to: quad.to, night: theme.night, loopLength })) {
    paintBridgeCanvas(context, [{ kind: 'line', ...stroke }])
  }
}

/** Race tiles own the shoulders and opaque base too, including pixels
 * between antialiased texture quads. Editor tiles remain overlays. */
function roadTiles(geometry: TrackGeometry, art: EnvironmentBitmapArt, night: boolean, theme?: RacePaintTheme, painterKey = ''): BakeableBitmapTiles {
  const quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
  const { daylight } = art
  const land = daylight ? shoulderLandClip(geometry) : undefined
  const shoreline = land && painterKey ? editorWaterIndex(geometry) : undefined
  const index = indexBitmapItems(quads, quad => theme ? quad.edge : quad.road, theme ? RACE_ROAD_PADDING : daylight ? VERGE_PADDING : 0)
  const repeat = roadTextureRepeat(geometry.path.totalLength, geometry.path.closed)
  const loopLength = geometry.path.closed ? geometry.path.totalLength : undefined
  const identity = `road:${painterKey}:${night}:${repeat}`
  const tileIdentity = (key: string) => {
    const shore = shoreline?.get(key)
    return shore ? `${identity}:${JSON.stringify(shore)}` : identity
  }
  return new CachedBitmapTiles(index, (context, items, tile) => {
    if (theme) paintThemedRoadBase(context, items, geometry, theme)
    if (daylight) paintRoadShoulders(context, items, daylight.shoulder, loopLength, land)
    const paint = roadPatternPainter(context, art, repeat, night)
    for (const quad of items) paint(quad)
    if (daylight) lightSurface(context, daylight, tile)
  }, BITMAP_TILE_LIMIT, MIN_ROAD_ZOOM, tileIdentity)
}

/** Only the deck surface, markings and rails need a bitmap overlay.
 * Keep approach tiles below ground-level cars; deck tiles above them.
 * The original opaque vector deck is retained at all zoom levels. */
export function bridgeBitmapPrimitives(primitives: readonly BridgePrimitive[], approach: boolean): readonly BridgePrimitive[] {
  return primitives.filter(p => Boolean(p.rampApproach) === approach &&
    (p.kind === 'surface' || isBridgeMarking(p) || p.kind === 'wall'))
}

function isBridgeMarking(primitive: BridgePrimitive): boolean {
  return primitive.kind === 'marking' || primitive.kind === 'jump-lip'
}

/** Opaque structural base for the complete bitmap pass. */
function paintBridgeBase(context: CanvasRenderingContext2D, visible: readonly BridgePrimitive[], environment: TrackEnvironmentId, night: boolean): void {
  for (const p of visible) {
    if (isBridgeMarking(p)) continue
    if (p.kind === 'surface') {
      const spec = roadColorsForEnvironment(p.surface, environment)
      context.fillStyle = night ? spec.nightRoad : spec.road
      fillRoadPolygon(context, p.polygon)
    } else {
      paintBridgeCanvas(context, bridgePaintCommands(p, environment, night))
    }
  }
}

function paintBridgeSurface({ context, primitive, paintRoad, source, structure, repeat }: { context: CanvasRenderingContext2D; primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>; paintRoad: (quad: RoadRibbonQuad) => void; source: HTMLCanvasElement | undefined; structure: CanvasPattern | undefined; repeat: number }): void {
  if (!primitive.roadQuad) throw new Error('Bridge surface is missing its road texture quad')
  const quad = primitive.roadQuad
  const transform = source && structure ? roadBitmapTransform(quad, repeat, source.width) : undefined
  if (structure && transform) {
    structure.setTransform(transform)
    context.fillStyle = structure
    fillRoadPolygon(context, quad.edge)
  }
  paintRoad(quad)
  if (!structure || !transform || quad.surface !== 'street' || primitive.rampApproach) return
  context.save()
  context.globalAlpha = 0.28
  context.fillStyle = structure
  fillRoadPolygon(context, quad.road)
  context.restore()
}

function paintBridgeItem({ context, primitive, complete, paintRoad, source, structure, repeat, environment, night }: { context: CanvasRenderingContext2D; primitive: BridgePrimitive; complete: boolean; paintRoad: (quad: RoadRibbonQuad) => void; source: HTMLCanvasElement | undefined; structure: CanvasPattern | undefined; repeat: number; environment: TrackEnvironmentId; night: boolean }): void {
  if (complete && primitive.kind !== 'surface' && !isBridgeMarking(primitive)) return
  if (primitive.kind === 'surface') paintBridgeSurface({ context, primitive, paintRoad, source, structure, repeat })
  paintBridgeCanvas(context, bridgePaintCommands(primitive, environment, night, true))
}

function bridgeTiles(primitives: readonly BridgePrimitive[], geometry: TrackGeometry, art: EnvironmentBitmapArt, { environment, night, approach, complete = false }: {
  environment: TrackEnvironmentId
  night: boolean
  approach: boolean
  complete?: boolean | undefined
}): BakeableBitmapTiles | undefined {
  const items = complete ? primitives : bridgeBitmapPrimitives(primitives, approach)
  if (items.length === 0) return undefined
  const index = indexBitmapItems(items, p => p.kind === 'surface' && p.roadQuad ? p.roadQuad.edge : 'polygon' in p ? p.polygon : [p.start, p.end], complete ? 12 : 5)
  const repeat = roadTextureRepeat(geometry.path.totalLength, geometry.path.closed)
  return new CachedBitmapTiles(index, (context, visible, tile) => {
    const paintRoad = roadPatternPainter(context, art, repeat, night)
    const source = art.bridge
    const structure = source ? repeatPattern(context, source) : undefined
    // A complete race pass first paints the structural underlay, side faces,
    // edge colors and opaque surface base. The texture overlay then keeps the
    // previous deck footprint without submitting the same geometry to Phaser.
    if (complete) paintBridgeBase(context, visible, environment, night)
    // Preserve canonical surface, marking and wall painter order per tile.
    for (const p of visible) {
      paintBridgeItem({ context, primitive: p, complete, paintRoad, source, structure, repeat, environment, night })
    }
    if (art.daylight) lightSurface(context, art.daylight, tile)
  }, BITMAP_TILE_LIMIT, 0.18, `bridge:${environment}:${night}:${approach}:${complete}:${repeat}`)
}

type BankSegment = { readonly start: Vector2; readonly end: Vector2 }
export const WATER_BANK_RADIUS = 13
export const WATER_SHALLOW_RADIUS = 32

type ElevationFace =
  | { readonly kind: 'hill-mask'; readonly triangle: TerrainTriangle; readonly level: number }
  | { readonly kind: 'slope'; readonly triangle: TerrainTriangle; readonly shade: number; readonly level: number }

type TerrainBitmapItem =
  | { readonly kind: 'bank'; readonly segment: BankSegment }
  | { readonly kind: 'hill-bank'; readonly segment: BankSegment }
  | { readonly kind: 'hill-upper-bank'; readonly segment: BankSegment }
  | { readonly kind: 'water'; readonly triangle: TerrainTriangle }
  | { readonly kind: 'hill-shadow'; readonly triangle: TerrainTriangle }
  | { readonly kind: 'hill-upper-shadow'; readonly triangle: TerrainTriangle }
  | { readonly kind: 'hill-upper-ground-shadow'; readonly triangle: TerrainTriangle }
  | ElevationFace

/** Subdivide long compacted contour edges before spatial indexing. The
 * exact original boundary is preserved, including the shores of islands. */
export function splitBankSegment(start: Vector2, end: Vector2): readonly BankSegment[] {
  const count = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / TILE))
  const at = (t: number): Vector2 => ({
    x: start.x + (end.x - start.x) * t,
    y: start.y + (end.y - start.y) * t,
  })
  return Array.from({ length: count }, (_, i) => ({ start: at(i / count), end: at((i + 1) / count) }))
}

function appendUpperHillItems(items: TerrainBitmapItem[], surface: TrackGeometry['path']['terrainSurface']): void {
  // The second boundary is the foot of the extra slope, not its summit.
  // Project onto both lower terraces and ground. Painting clips or covers
  // the projections to keep them on their intended receiving surfaces.
  const upperContours = surface.visualLevelTwoContours ?? []
  for (const contour of upperContours) {
    for (let i = 0; i < contour.points.length; i++) {
      const a = contour.points[i], b = contour.points[(i + 1) % contour.points.length]
      if (!a || !b) continue
      for (const segment of splitBankSegment(a, b)) items.push({ kind: 'hill-upper-bank', segment })
    }
  }
  for (const component of buildTerrainComponents(upperContours, 'hill')) {
    for (const [kind, height] of [
      ['hill-upper-shadow', WORLD_ELEVATION.levelHeight],
      ['hill-upper-ground-shadow', WORLD_ELEVATION.levelHeight * 2],
    ] as const) {
      const projected = mapTerrainComponent(component, point => projectSunShadow(point, height))
      for (const triangle of tileTerrainComponent(projected, TILE)) items.push({ kind, triangle })
    }
  }
}

function appendSlopeFacets(items: TerrainBitmapItem[], facets: Extract<TerrainPrimitive, { kind: 'hill-slope' }>['facets'], level: number): void {
  for (const facet of facets) {
    items.push({ kind: 'slope', ...facet, level })
    if (level > 1) items.push({ kind: 'hill-mask', triangle: facet.triangle, level })
  }
}

function appendHillPrimitives(items: TerrainBitmapItem[], surface: TrackGeometry['path']['terrainSurface'], part: 'all' | 'water' | 'hill', regionalCache?: RegionalTerrainMeshCache): void {
  const hillPrimitives = part === 'water' || !surface.contours.some(contour => contour.kind === 'hill')
    ? []
    : buildTerrainPresentation(surface, 'full', regionalCache)
  for (const primitive of hillPrimitives) {
    if (primitive.kind === 'hill-slope') {
      const level = elevationLevelForHeight(primitive.height)
      appendSlopeFacets(items, primitive.facets, level)
      continue
    }
    if (primitive.kind !== 'hill-plateau') continue
    const level = elevationLevelForHeight(primitive.height)
    if (level <= 1) continue
    for (const triangle of primitive.triangles) items.push({ kind: 'hill-mask', triangle, level })
  }
}

function appendContourBanks(items: TerrainBitmapItem[], contour: TrackGeometry['path']['terrainSurface']['contours'][number]): void {
  const kind = contour.kind === 'water' ? 'bank' : 'hill-bank'
  for (let i = 0; i < contour.points.length; i++) {
    const a = contour.points[i], b = contour.points[(i + 1) % contour.points.length]
    if (!a || !b) continue
    for (const segment of splitBankSegment(a, b)) items.push({ kind, segment })
  }
}

/** Index the exact visual shoreline and hill boundary, independently of face fill. */
function appendTerrainBanks(items: TerrainBitmapItem[], contours: TrackGeometry['path']['terrainSurface']['contours'], part: 'all' | 'water' | 'hill'): void {
  for (const contour of contours) {
    if ((contour.kind !== 'water' && contour.kind !== 'hill') || contour.points.length < 3) continue
    if (part !== 'all' && contour.kind !== part) continue
    appendContourBanks(items, contour)
  }
}

function appendBaseHillItems(items: TerrainBitmapItem[], contours: TrackGeometry['path']['terrainSurface']['contours'], includeShadows: boolean): void {
  const level = elevationLevelForHeight(WORLD_ELEVATION.levelHeight)
  for (const component of buildTerrainComponents(contours, 'hill')) {
    for (const triangle of tileTerrainComponent(component, TILE)) items.push({ kind: 'hill-mask', triangle, level })
    if (includeShadows) {
      const projected = mapTerrainComponent(component, point => projectSunShadow(point, WORLD_ELEVATION.levelHeight))
      for (const triangle of tileTerrainComponent(projected, TILE)) items.push({ kind: 'hill-shadow', triangle })
    }
  }
}

export function terrainBitmapIndex(geometry: TrackGeometry, includeShadows = false, part: 'all' | 'water' | 'hill' = 'all', regionalCache?: RegionalTerrainMeshCache): Map<string, TerrainBitmapItem[]> {
  const surface = geometry.path.terrainSurface
  const items: TerrainBitmapItem[] = []
  const contours = surface.visualContours ?? surface.contours
  appendTerrainBanks(items, contours, part)
  // Tiling the water components avoids indexing a huge triangulated interior
  // as one primitive. Component holes remain empty, including land islands.
  for (const component of part === 'hill' ? [] : buildTerrainComponents(surface.contours, 'water')) {
    for (const triangle of tileTerrainComponent(component, TILE)) items.push({ kind: 'water', triangle })
  }
  // Keep the rounded union outline and level-one shadow authoritative for
  // legacy hills. The canonical mesh contributes only upper-level masks and
  // road-aware slopes; those masks are clipped to the same visual footprint.
  if (part !== 'water') {
    appendBaseHillItems(items, contours, includeShadows)
    appendUpperHillItems(items, surface)
  }
  appendHillPrimitives(items, surface, part, regionalCache)
  return indexBitmapItems(items, item => 'segment' in item
    ? [item.segment.start, item.segment.end] : item.triangle, Math.max(WATER_SHALLOW_RADIUS, HILL_FIELD_PADDING) + 2)
}

function appendTriangle(context: CanvasRenderingContext2D, [a, b, c]: TerrainTriangle): void {
  context.moveTo(a.x, a.y)
  context.lineTo(b.x, b.y)
  context.lineTo(c.x, c.y)
  context.closePath()
}

function bankStroke(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], width: number, { style, alpha, kind = 'bank' }: {
  style: string | CanvasPattern
  alpha: number
  kind?: ('bank' | 'hill-bank' | 'hill-upper-bank') | undefined
}): void {
  context.beginPath()
  for (const item of items) {
    if (item.kind !== kind) continue
    context.moveTo(item.segment.start.x, item.segment.start.y)
    context.lineTo(item.segment.end.x, item.segment.end.y)
  }
  context.strokeStyle = style
  context.lineWidth = width
  context.lineCap = 'round'
  context.globalAlpha = alpha
  context.stroke()
  context.globalAlpha = 1
}

/** Rasterize the canonical masks and grade buckets in world-aligned coordinates. */
function rasterizeHillField(field: ReturnType<typeof createArtCanvas>, fieldSize: number, left: number, top: number, levelFaces: readonly ElevationFace[]) {
  field.context.setTransform(1, 0, 0, 1, 0, 0)
  field.context.clearRect(0, 0, fieldSize, fieldSize)
  field.context.save()
  field.context.setTransform(1 / HILL_FIELD_STEP, 0, 0, 1 / HILL_FIELD_STEP,
    (HILL_FIELD_PADDING - left) / HILL_FIELD_STEP,
    (HILL_FIELD_PADDING - top) / HILL_FIELD_STEP)
  field.context.beginPath()
  for (const face of levelFaces) {
    if (face.kind === 'hill-mask') appendTriangle(field.context, face.triangle)
  }
  field.context.fillStyle = '#000000'
  field.context.fill()
  field.context.clip()
  // Red is rock coverage, green/blue are opposing light directions.
  // The canonical mesh supplies the road-aware grades; only these masks
  // are filtered. No texture, physics or hazard data is interpolated.
  for (let bucket = 0; bucket < 9; bucket++) {
    field.context.beginPath()
    for (const face of levelFaces) {
      if (face.kind === 'slope' && Math.max(0, Math.min(8, Math.round((face.shade + 1) * 4))) === bucket) {
        appendTriangle(field.context, face.triangle)
      }
    }
    const light = Math.max(0, bucket - 4) * 63
    const shadow = Math.max(0, 4 - bucket) * 63
    field.context.fillStyle = `rgb(255,${light},${shadow})`
    field.context.fill()
  }
  field.context.restore()
  return smoothHillField(field.context.getImageData(0, 0, fieldSize, fieldSize).data, fieldSize, fieldSize)
}

/** Clip upper-terrace shadows to their lower receiving hill. */
function paintUpperHillShadow(target: CanvasRenderingContext2D, level: number, items: readonly TerrainBitmapItem[], levelFaces: readonly ElevationFace[], night: boolean): void {
  if (level !== 1 || !items.some(item => item.kind === 'hill-upper-shadow')) return
  // The next upper-level paint covers this shadow on its own footprint;
  // clip it to the hill so it does not tint water or bare ground here.
  target.save()
  target.beginPath()
  for (const face of levelFaces) {
    if (face.kind === 'hill-mask') appendTriangle(target, face.triangle)
  }
  target.clip()
  target.beginPath()
  for (const item of items) {
    if (item.kind === 'hill-upper-shadow') appendTriangle(target, item.triangle)
  }
  target.fillStyle = night ? 'rgba(8,18,13,0.11)' : 'rgba(8,18,13,0.28)'
  target.fill()
  bankStroke(target, items, 16, { style: '#172218', alpha: night ? 0.09 : 0.18, kind: 'hill-upper-bank' })
  target.restore()
}

function appendHillFootprint(target: CanvasRenderingContext2D, level: number, levelFaces: readonly ElevationFace[], faces: readonly ElevationFace[]): void {
  const footprintFaces = level === 1
    ? levelFaces
    : faces.filter(face => face.kind === 'hill-mask' && face.level === 1)
  for (const face of footprintFaces) {
    if (face.kind === 'hill-mask') appendTriangle(target, face.triangle)
  }
}

function hillMaskWriter(mask: ReturnType<typeof createArtCanvas>, fieldSize: number,
  shading: ReturnType<typeof elevationMaterialForLevel>['shading'], exposure: number, values: ReturnType<typeof rasterizeHillField>) {
  const maskPixels = mask.context.createImageData(fieldSize, fieldSize)
  return (channel: 'coverage' | 'rock' | 'lighting'): void => {
    const lightColor = shading.slopeLight.split(',').map(Number)
    const shadowColor = shading.slopeShadow.split(',').map(Number)
    for (let offset = 0; offset < values.length; offset += 4) {
      const weights = hillMaterialWeights(values, offset)
      if (channel === 'lighting') {
        const light = weights.light * shading.slopeLightStrength * 4 * exposure
        const shadow = weights.shadow * shading.slopeShadowStrength * 4 * exposure
        const strength = light + shadow
        for (let c = 0; c < 3; c++) {
          maskPixels.data[offset + c] = strength > 0
            ? ((lightColor[c] ?? 0) * light + (shadowColor[c] ?? 0) * shadow) / strength
            : 0
        }
        maskPixels.data[offset + 3] = Math.min(1, strength) * 255
      } else {
        maskPixels.data[offset] = 255
        maskPixels.data[offset + 1] = 255
        maskPixels.data[offset + 2] = 255
        maskPixels.data[offset + 3] = weights[channel] * 255
      }
    }
    mask.context.putImageData(maskPixels, 0, 0)
  }
}

/** Rasterize only the padded tile's geometry at a bounded, world-aligned
 * resolution. The result is reused for the material and directional lighting
 * masks, not sampled during gameplay. */
function paintHillBitmap(
  target: CanvasRenderingContext2D,
  faces: readonly ElevationFace[],
  items: readonly TerrainBitmapItem[],
  { art, tile, night, snow }: { art: EnvironmentBitmapArt; tile: GroundTile; night: boolean; snow: boolean },
): void {
  const resolution = target.canvas.width
  const left = tile.x * TILE
  const top = tile.y * TILE
  const fieldWorldSize = TILE + HILL_FIELD_PADDING * 2
  const fieldSize = fieldWorldSize / HILL_FIELD_STEP
  const field = createArtCanvas(fieldSize)
  const mask = createArtCanvas(fieldSize)
  const hill = createArtCanvas(resolution)
  const rock = createArtCanvas(resolution)
  const worldTransform = (context: CanvasRenderingContext2D): void => {
    context.setTransform(resolution / TILE, 0, 0, resolution / TILE,
      -left * resolution / TILE, -top * resolution / TILE)
  }
  const drawField = (context: CanvasRenderingContext2D): void => {
    context.drawImage(mask.canvas, left - HILL_FIELD_PADDING, top - HILL_FIELD_PADDING,
      fieldWorldSize, fieldWorldSize)
  }
  for (const [level, levelFaces] of groupElevationFaces(faces)) {
    if (!levelFaces.some(face => face.kind === 'hill-mask')) continue
    const material = elevationMaterialForLevel(art.elevationMaterials, level)
    const shading = snow ? { ...material.shading, slopeShadow: '30,45,65', slopeLight: '238,246,255', slopeShadowStrength: .19, slopeLightStrength: .10 } : material.shading
    const exposure = night ? 0.65 : 1
    const values = rasterizeHillField(field, fieldSize, left, top, levelFaces)
    const writeMask = hillMaskWriter(mask, fieldSize, shading, exposure, values)
    worldTransform(hill.context)
    hill.context.clearRect(left, top, TILE, TILE)
    if (snow) {
      // One opaque, world-aligned material on both plateau and slope. The
      // canonical elevation lighting below still distinguishes both levels.
      paintSnowGroundTile(hill.context, getSnowGroundArt(night), tile)
    } else {
      hill.context.fillStyle = repeatPattern(hill.context, material.plateau)
      hill.context.fillRect(left, top, TILE, TILE)
      hill.context.fillStyle = shading.plateauGlaze
      hill.context.fillRect(left, top, TILE, TILE)

      worldTransform(rock.context)
      rock.context.clearRect(left, top, TILE, TILE)
      rock.context.fillStyle = repeatPattern(rock.context, material.slope)
      rock.context.fillRect(left, top, TILE, TILE)
      writeMask('rock')
      rock.context.globalCompositeOperation = 'destination-in'
      drawField(rock.context)
      rock.context.globalCompositeOperation = 'source-over'
      hill.context.drawImage(rock.canvas, left, top, TILE, TILE)
    }

    // Level two reuses the highest authored texture, with a subtle baked
    // warm shadow to keep its greater height readable in every environment.
    if (level > 1) {
      hill.context.fillStyle = snow ? 'rgba(30,45,65,0.16)' : 'rgba(20,18,14,0.16)'
      hill.context.fillRect(left, top, TILE, TILE)
    }

    writeMask('lighting')
    drawField(hill.context)
    writeMask('coverage')
    hill.context.globalCompositeOperation = 'destination-in'
    drawField(hill.context)
    hill.context.globalCompositeOperation = 'source-over'

    // The continuous opacity fades inward from the rounded outline. Clip the
    // outer footprint so a neighboring water hazard never acquires hill art.
    target.save()
    target.beginPath()
    appendHillFootprint(target, level, levelFaces, faces)
    target.clip()
    target.drawImage(hill.canvas, left, top, TILE, TILE)
    target.restore()

    paintUpperHillShadow(target, level, items, levelFaces, night)
  }
}

/** Painter order: sand outside, deep water, translucent shallow shelves
 * clipped to water, narrow contact foam, then the textured mountain faces.
 * All patterns are world anchored across tile boundaries. */
export function paintTerrainBitmap(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], art: EnvironmentBitmapArt, { tile, night = false, snow = false }: {
  tile: GroundTile
  night?: boolean | undefined
  snow?: boolean | undefined
}): void {
  paintTerrainShadows(context, items, night)
  paintWaterAndBanks(context, items, art, tile)
  const faces = items.filter((item): item is ElevationFace => item.kind === 'slope' || item.kind === 'hill-mask')
  // A subtle contact shadow uses the same rounded bank as water; the
  // continuous field owns all interior rock and lighting transitions.
  bankStroke(context, items, 12, { style: '#15202a', alpha: 0.055, kind: 'hill-bank' })
  if (faces.length > 0) paintHillBitmap(context, faces, items, { art, tile, night, snow })
  if (!snow && art.daylight) lightSurface(context, art.daylight, tile)
}

function paintTerrainShadows(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], night: boolean): void {
  // Projected shadows were beneath the existing textured terrain overlay.
  // One combined path avoids double darkening on internal triangle edges.
  if (items.some(item => item.kind === 'hill-shadow' || item.kind === 'hill-upper-shadow' || item.kind === 'hill-upper-ground-shadow')) {
    context.beginPath()
    for (const item of items) {
      if (item.kind === 'hill-shadow' || item.kind === 'hill-upper-shadow' || item.kind === 'hill-upper-ground-shadow') {
        appendTriangle(context, item.triangle)
      }
    }
    context.fillStyle = night ? 'rgba(8,18,13,0.10)' : 'rgba(8,18,13,0.22)'
    context.fill()
  }
}

function paintWaterAndBanks(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], art: EnvironmentBitmapArt, tile: GroundTile): void {
  const palette = art.terrainPalette
  const bankScale = palette.bankScale ?? 1
  const shallowScale = palette.shallowScale ?? 1
  // Overlapping low-opacity rounded bands disguise hard grid steps without
  // altering the authored shoreline or extending the opaque water mask.
  bankStroke(context, items, WATER_BANK_RADIUS * 2 * bankScale, { style: palette.outerBank, alpha: 0.16 })
  bankStroke(context, items, 23 * bankScale, { style: palette.outerBank, alpha: 0.27 })
  bankStroke(context, items, 18 * bankScale, { style: repeatPattern(context, art.sand), alpha: 0.65 })
  bankStroke(context, items, 13 * bankScale, { style: repeatPattern(context, art.sand), alpha: 0.78 })
  bankStroke(context, items, 8 * bankScale, { style: palette.wetBank, alpha: 0.62 })

  context.save()
  context.beginPath()
  for (const item of items) {
    if (item.kind === 'water') appendTriangle(context, item.triangle)
  }
  context.fillStyle = repeatPattern(context, art.water)
  context.fill()
  context.clip()
  // Transparent navy glaze deepens the center without hiding the painted
  // caustics. The two inner bands gradually restore the shallows.
  // fillRect covers the current tile in world coordinates via its clip.
  context.fillStyle = palette.deepGlaze
  context.fill()
  bankStroke(context, items, WATER_SHALLOW_RADIUS * 2 * shallowScale, { style: palette.shallow[0], alpha: 0.10 })
  bankStroke(context, items, 54 * shallowScale, { style: palette.shallow[0], alpha: 0.14 })
  bankStroke(context, items, 44 * shallowScale, { style: palette.shallow[1], alpha: 0.16 })
  bankStroke(context, items, 33 * shallowScale, { style: palette.shallow[1], alpha: 0.16 })
  bankStroke(context, items, 23 * shallowScale, { style: palette.shallow[2], alpha: 0.18 })
  bankStroke(context, items, 12 * shallowScale, { style: palette.shallow[2], alpha: 0.20 })
  bankStroke(context, items, 3 * shallowScale, { style: palette.contact, alpha: 0.55 })
  if (palette.waterDetail === 'oil-slicks') paintHarborOilSlicks(context, tile)
  context.restore()
}

// The editable road and the water renderer share an immutable tile index.
// Only road tiles near a changed shoreline need their verges repainted.
const waterByContours = new WeakMap<TrackGeometry['path']['terrainSurface']['contours'], Map<string, TerrainBitmapItem[]>>()

function editorWaterIndex(geometry: TrackGeometry): Map<string, TerrainBitmapItem[]> {
  const { contours } = geometry.path.terrainSurface
  let index = waterByContours.get(contours)
  if (!index) {
    index = terrainBitmapIndex(geometry, false, 'water')
    waterByContours.set(contours, index)
  }
  return index
}

function terrainTiles(geometry: TrackGeometry, art: EnvironmentBitmapArt, theme?: RacePaintTheme, { part = 'all', limit = BITMAP_TILE_LIMIT, regionalCache, minimumZoom = 0.18, night = theme?.night ?? false }: {
  part?: ('all' | 'water' | 'hill') | undefined
  limit?: number | undefined
  regionalCache?: RegionalTerrainMeshCache | undefined
  minimumZoom?: number | undefined
  night?: boolean | undefined
} = {}): BakeableBitmapTiles {
  const index = part === 'water' ? editorWaterIndex(geometry) : terrainBitmapIndex(geometry, Boolean(theme), part, regionalCache)
  return new CachedBitmapTiles(index, (context, items, tile) => {
    paintTerrainBitmap(context, items, art, { tile, night, snow: theme?.snow ?? false })
  }, limit, minimumZoom, `terrain:${night}:${theme?.snow ?? false}`)
}

// Water does not depend on road grade. Editor road changes only rebuild the
// road/bridge passes and the hill pass (whose slope does depend on roads).
export function createEditorWaterBitmapTiles(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, limit: number): BakeableBitmapTiles | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  return art ? new CoarseTerrainBitmapTiles(terrainTiles(geometry, art, undefined, { part: 'water', limit, regionalCache: undefined, minimumZoom: 0, night }), limit) : undefined
}

export function createEditorHillBitmapTiles(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, limit: number, regionalCache?: RegionalTerrainMeshCache): BakeableBitmapTiles | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  return art ? new CoarseTerrainBitmapTiles(terrainTiles(geometry, art, undefined, { part: 'hill', limit, regionalCache, minimumZoom: 0, night }), limit) : undefined
}

export function createEditorRoadBitmapLayers(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, shadowMode: TrackShadowMode): Omit<EnvironmentBitmapLayers, 'terrain'> | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  if (!art) return undefined
  const bridge = buildBridgePresentation(geometry, shadowMode)
  return {
    road: roadTiles(geometry, art, night, undefined, environment),
    bridgeApproach: bridgeTiles(bridge, geometry, art, { environment, night, approach: true }),
    bridgeDeck: bridgeTiles(bridge, geometry, art, { environment, night, approach: false }),
  }
}

export interface EnvironmentBitmapLayers {
  readonly road: BakeableBitmapTiles
  readonly terrain: BakeableBitmapTiles
  readonly bridgeApproach: BakeableBitmapTiles | undefined
  readonly bridgeDeck: BakeableBitmapTiles | undefined
}

export function createMeadowBitmapLayers(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, shadowMode: TrackShadowMode = 'terrain'): EnvironmentBitmapLayers | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  if (!art) return undefined
  const bridge = buildBridgePresentation(geometry, shadowMode)
  return {
    road: roadTiles(geometry, art, night),
    terrain: terrainTiles(geometry, art, undefined, { part: 'all', limit: BITMAP_TILE_LIMIT, regionalCache: undefined, minimumZoom: 0.18, night }),
    bridgeApproach: bridgeTiles(bridge, geometry, art, { environment, night, approach: true }),
    bridgeDeck: bridgeTiles(bridge, geometry, art, { environment, night, approach: false }),
  }
}

/** Complete immutable race passes; streaming/editor/flyover keep their
 * original overlay sources and vector fallback. Walls keep their own depth. */
export interface RaceBitmapLayers extends EnvironmentBitmapLayers {
  readonly bridgeWalls: BakeableBitmapTiles | undefined
}

export function createRaceBitmapLayers(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, snow = false): RaceBitmapLayers | undefined {
  const loaded = getEnvironmentBitmapArt(environment, night)
  if (!loaded) return undefined
  const art = snow ? { ...loaded, daylight: undefined } : loaded
  const theme = { environment, night, snow }
  const passes = bridgeRenderPasses(buildBridgePresentation(geometry))
  return {
    road: roadTiles(geometry, art, night, theme),
    terrain: terrainTiles(geometry, art, theme),
    bridgeApproach: bridgeTiles([...passes.underlay, ...passes.rampApproach], geometry, art, { environment, night, approach: true, complete: true }),
    bridgeDeck: bridgeTiles(passes.deck, geometry, art, { environment, night, approach: false, complete: true }),
    bridgeWalls: bridgeTiles(passes.walls, geometry, art, { environment, night, approach: false, complete: true }),
  }
}

export function drawBitmapTiles(context: CanvasRenderingContext2D, tiles: BitmapTiles, view: GroundViewport): void {
  for (const tile of tiles.visible(view)) {
    context.drawImage(tiles.image(tile), tile.x * TILE, tile.y * TILE)
  }
}
