import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { citySidewalks } from './citySidewalk'
import { CITY_WALK_PADDING } from './streetFrontages'
import { districtRoadPaint } from './districtRoadPaint'
import type { SceneryZones } from '@/domain/track/sceneryZones'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { appendTriangle, paintHillContact, repeatPattern, WATER_SHALLOW_RADIUS, type BankSegment, type ElevationFace, type TerrainBitmapItem } from './terrainBitmapPrimitives'
export { WATER_BANK_RADIUS, WATER_SHALLOW_RADIUS } from './terrainBitmapPrimitives'
import { lightSurface } from './daylightArt'
import { fillRoadPolygon, paintGradeShoulder, paintRoadShoulders, replaceRoadPolygon, roadEdgeStyle, shoulderLandClip } from './roadShoulder'
import { circuitEdgeStrips, createCircuitEdgePainter, usesCircuitEdgePaint } from './circuitEdgePaint'
import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import type { SurfaceId, Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { GROUND_TILE_SIZE, groundViewportBounds, visibleGroundTiles, type GroundTile, type GroundViewport, type WorldBounds } from './groundTexture'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from './roadRibbonQuads'
import { createArtCanvas, getEnvironmentBitmapArt, type EnvironmentBitmapArt } from './meadowBitmapArt'
import { buildTerrainComponents, mapTerrainComponent, tileTerrainComponent } from '@/phaser/rendering/terrainTopology'
import { buildTerrainPresentation, type TerrainPrimitive, type RegionalTerrainMeshCache } from '@/phaser/rendering/terrainMesh'
import { cliffShoreSegments } from './cliffShore'
import { paintCliffShore } from './cliffShorePaint'
import { paintWaterAndBanks } from './waterMaterials'
import { roadBlendCss } from './roadBlendColor'
import { BLEND_PATCH_LENGTH, roadBlendPainter } from './roadBlendTexture'
import { roadTextureRepeat } from './roadTextureVariants'
import { buildBridgePresentation, bridgeRenderPasses, type BridgePrimitive } from '@/phaser/rendering/bridgeRenderer'
import { projectSunShadow, terrainRoadShadowAlpha, type TrackShadowMode } from '@/phaser/rendering/lighting'
import { roadColorsForEnvironment } from './roadMaterials'
import { environmentRoadStrokes } from './environmentRoadStrokes'
import { ROOM_PADDING, roomRoadside } from './kidsRoom/roadside'
import { kidsRoomRoadStrip } from './kidsRoomRoadArt'
import { roadGradeLight } from './roadGradeTreatment'
import { BRIDGE_THEMES, bridgePaintCommands, bridgeRimPolygons, paintBridgeCanvas } from './bridgeMaterials'
import { BRIDGE_PIER_FOOT_RADIUS } from './bridgePrimitives'
import { elevationLevelForHeight } from './elevationMaterials'
import { HILL_FIELD_PADDING } from './hillMaterialField'
import { hillShadowFilter, paintHillBitmap } from './hillBitmapPaint'
import { usesKidsRoomHillRims } from './kidsRoom/terrainRims'
import { snowRailCap, paintDaySnowBerms, paintNightSnowBerms } from './daySnowMaterials'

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
const DETAIL_KEY_PARTS = 2
const COARSE_KEY_PARTS = 3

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
  private allTiles: readonly GroundTile[] | undefined
  private readonly sourceGroups = new Map<string, readonly GroundTile[]>()
  private readonly progress = new Map<string, number>()

  constructor(private readonly source: BakeableBitmapTiles, private readonly limit: number) {}

  all(): readonly GroundTile[] {
    this.allTiles ??= this.source.all()
    return this.allTiles
  }

  visible(view: GroundViewport, bounds = groundViewportBounds(view)): readonly GroundTile[] {
    if (this.limit <= 0) return []
    const sourceTiles = this.all()
    const intersects = (tile: GroundTile): boolean => {
      const left = tile.x * TILE, top = tile.y * TILE
      return left + TILE >= bounds.left && left <= bounds.right && top + TILE >= bounds.top && top <= bounds.bottom
    }
    const inView = sourceTiles.filter(intersects)
    if (inView.length === 0) return []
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
      this.sourceGroups.delete(coarse)
      this.sourceGroups.set(coarse, tiles)
      while (this.sourceGroups.size > cacheLimit) {
        const oldest = this.sourceGroups.keys().next().value
        if (oldest === undefined) break
        this.sourceGroups.delete(oldest)
      }
    }
    return result
  }

  /** Reconciliation happens before a replacement source selects its viewport.
   * Resolve the complete world group from its key, independent of visibility.
   * Unknown painter identities must never be reused as if the pixels matched. */
  tileContentKey(key: string): string | undefined {
    const parts = key.split(':')
    if (parts.length === DETAIL_KEY_PARTS) return this.source.tileContentKey?.(key)
    const tiles = this.sourceGroups.get(key) ?? this.sourceGroupForKey(parts)
    if (!tiles.length) return undefined
    const identities: (readonly [string, string])[] = []
    for (const tile of tiles) {
      const member = keyFor(tile)
      const identity = this.source.tileContentKey?.(member)
      if (identity === undefined) return undefined
      identities.push([member, identity])
    }
    return JSON.stringify(identities)
  }

  private sourceGroupForKey(parts: readonly string[]): readonly GroundTile[] {
    const [x, y, size] = parts.map(Number)
    if (parts.length !== COARSE_KEY_PARTS || x === undefined || y === undefined || size === undefined) return []
    const factor = size / TILE
    if (![x, y, factor].every(Number.isSafeInteger) || factor < 1 || factor > MAX_COARSE_TERRAIN_FACTOR) return []
    // Detailed tiles need only one exact painter lookup; sparse overview
    // groups scan the immutable tile list, never an unbounded world rectangle.
    if (factor === 1) return [{ x, y, variant: 0 }]
    return this.all().filter(tile => Math.floor(tile.x / factor) === x && Math.floor(tile.y / factor) === y)
  }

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
export function roadBitmapTransform(quad: RoadRibbonQuad, repeat: number, size: number, variants = 1,
  width = ROAD_GEOMETRY.surfaceWidth): DOMMatrix2DInit | undefined {
  const dx = quad.to.x - quad.from.x
  const dy = quad.to.y - quad.from.y
  const length = Math.hypot(dx, dy)
  if (!(length > 0.001)) return undefined
  const tx = dx / length, ty = dy / length
  const nx = -ty, ny = tx
  const stripLength = repeat * variants
  const longitudinalRepeat = quad.blend ? BLEND_PATCH_LENGTH : repeat
  const phase = quad.blend ? quad.blend.offset + BLEND_PATCH_LENGTH / 2
    : ((quad.from.distance % stripLength) + stripLength) % stripLength
  return {
    a: nx * width / size, b: ny * width / size,
    c: tx * longitudinalRepeat / size, d: ty * longitudinalRepeat / size,
    e: quad.from.x - nx * width / 2 - tx * phase,
    f: quad.from.y - ny * width / 2 - ty * phase,
  }
}

/** Ordinary and elevated roads deliberately use the identical bitmap
 * swatches, width, variation count and canonical longitudinal phase. */
function roadPatternPainter(context: CanvasRenderingContext2D, art: EnvironmentBitmapArt, repeat: number,
  night: boolean, { blendPattern, district }: {
    blendPattern: ReturnType<typeof roadBlendPainter>
    district?: ReturnType<typeof districtRoadPaint>
  }): (quad: RoadRibbonQuad) => void {
  const finish = district?.painter(context)
  const patterns: Record<SurfaceId, CanvasPattern> = {
    street: repeatPattern(context, art.road.street),
    dirt: repeatPattern(context, art.road.dirt),
    ice: repeatPattern(context, art.road.ice),
  }
  return quad => {
    const source = art.road[quad.surface]
    const transform = roadBitmapTransform(quad, repeat, source.width, source.height / source.width)
    if (!transform) return
    const pattern = quad.blend
      ? blendPattern(patterns, quad.blend, quad.from.distance)
      : patterns[quad.surface]
    pattern.setTransform(transform)
    context.fillStyle = pattern
    fillRoadPolygon(context, quad.road, quad)
    finish?.(quad, transform)
    paintRoadGrade(context, quad, night)
  }
}

function paintRoadGrade(context: CanvasRenderingContext2D, quad: RoadRibbonQuad, night: boolean): void {
  const { color, alpha } = roadGradeLight(quad.grade, quad.from, quad.to, night, quad.terrainHeight)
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

interface RacePaintTheme {
  readonly snow?: boolean
  readonly wet?: boolean
  readonly environment: TrackEnvironmentId
  readonly night: boolean
}

function roadBaseColor(quad: RoadRibbonQuad, theme: RacePaintTheme): string {
  const key = theme.night ? 'nightRoad' : 'road'
  return quad.blend
    ? roadBlendCss(quad.blend, quad.to.distance - quad.from.distance, theme.environment, key)
    : roadColorsForEnvironment(quad.surface, theme.environment)[key]
}

function paintThemedRoadBase(context: CanvasRenderingContext2D, items: readonly RoadRibbonQuad[], geometry: TrackGeometry, theme: RacePaintTheme): void {
  for (const pass of ['edge', 'road'] as const) for (const quad of items) {
    context.fillStyle = pass === 'edge' ? roadEdgeStyle(context, quad, theme.environment, theme.night) : roadBaseColor(quad, theme)
    fillRoadPolygon(context, quad[pass], quad)
  }
  paintRoadDetails(context, items, theme, geometry.path.closed ? geometry.path.totalLength : undefined)
}

function paintRoadDetails(context: CanvasRenderingContext2D, items: readonly RoadRibbonQuad[], theme: RacePaintTheme, loopLength?: number): void {
  for (const quad of items) for (const stroke of environmentRoadStrokes(theme.environment, quad.surface, quad.from, { to: quad.to, night: theme.night, loopLength })) {
    paintBridgeCanvas(context, [{ kind: 'line', ...stroke }])
  }
}

function kidsRoomRoadTiles(geometry: TrackGeometry, art: EnvironmentBitmapArt, theme: RacePaintTheme, zones?: SceneryZones): BakeableBitmapTiles {
  const { night } = theme
  const quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
  const repeat = roadTextureRepeat(geometry.path.totalLength, geometry.path.closed)
  const blendPattern = roadBlendPainter(repeat, true)
  const loopLength = geometry.path.closed ? geometry.path.totalLength : undefined
  const strips = {
    street: kidsRoomRoadStrip(art.road.street, 'street', night),
    dirt: kidsRoomRoadStrip(art.road.dirt, 'dirt', night),
    ice: kidsRoomRoadStrip(art.road.ice, 'ice', night),
  }
  const sides = roomRoadside(zones, night, geometry.path)
  const land = sides && shoulderLandClip(geometry, ROOM_PADDING)
  const shore = land && editorWaterIndex(geometry)
  const index = indexBitmapItems(quads, quad => quad.edge, sides ? ROOM_PADDING : RACE_ROAD_PADDING)
  const identity = `adaptive-road:${night}:${repeat}`
  const key = sides ? (id: string) => `${identity}:${JSON.stringify(shore?.get(id))}:${sides.key(index.get(id) ?? [])}` : identity
  return new CachedBitmapTiles(index, (context, items, tile) => {
    const patterns = {
      street: repeatPattern(context, strips.street),
      dirt: repeatPattern(context, strips.dirt),
      ice: repeatPattern(context, strips.ice),
    }
    const origin = { x: tile.x * TILE, y: tile.y * TILE }
    for (const quad of items) {
      const source = strips[quad.surface]
      const transform = roadBitmapTransform(quad, repeat, source.width, source.height / source.width, ROAD_GEOMETRY.edgeWidth)
      if (!transform) continue
      const pattern = quad.blend ? blendPattern(patterns, quad.blend, quad.from.distance) : patterns[quad.surface]
      pattern.setTransform(transform)
      context.fillStyle = pattern
      replaceRoadPolygon(context, quad, origin, TILE)
    }
    context.save()
    context.globalCompositeOperation = 'source-atop'
    for (const quad of items) paintRoadGrade(context, quad, night)
    context.restore()
    sides?.paint(context, items, land)
    paintRoadDetails(context, items, theme, loopLength)
    if (art.daylight) lightSurface(context, art.daylight, tile)
  }, BITMAP_TILE_LIMIT, MIN_ROAD_ZOOM, key)
}

type RoadTileMode = 'editor' | 'overlay' | 'race'

function roadTileIndex(geometry: TrackGeometry, quads: readonly RoadRibbonQuad[], mode: RoadTileMode, daylight: boolean, walks: boolean) {
  const padding = mode === 'race' ? RACE_ROAD_PADDING : daylight ? VERGE_PADDING : 0
  const land = daylight || walks ? shoulderLandClip(geometry, walks ? CITY_WALK_PADDING : undefined) : undefined
  const shoreline = land && mode === 'editor' ? editorWaterIndex(geometry) : undefined
  const reach = walks ? CITY_WALK_PADDING : padding
  return { land, shoreline, index: indexBitmapItems(quads, quad => quad.edge, reach) }
}

/** Every textured scene shares the road material bakes. */
function roadTiles(geometry: TrackGeometry, art: EnvironmentBitmapArt, theme: RacePaintTheme, mode: RoadTileMode, zones?: SceneryZones): BakeableBitmapTiles {
  const { night, environment } = theme
  if (environment === 'kids-room') return kidsRoomRoadTiles(geometry, art, theme, zones)
  const quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
  const { daylight } = art
  const walks = citySidewalks(roadsideZones(environment, zones), geometry.path)
  const { land, index, shoreline } = roadTileIndex(geometry, quads, mode, Boolean(daylight), Boolean(walks))
  const repeat = roadTextureRepeat(geometry.path.totalLength, geometry.path.closed)
  const blendPattern = roadBlendPainter(repeat)
  const district = environment === 'cityscape' ? districtRoadPaint(zones, art.districtStrips) : undefined
  const loopLength = geometry.path.closed ? geometry.path.totalLength : undefined
  const edgePaint = usesCircuitEdgePaint(environment)
  const paintCircuitEdges = edgePaint ? createCircuitEdgePainter(geometry.path, night, theme.wet) : undefined
  const edgeStrips = edgePaint && mode !== 'race' ? circuitEdgeStrips(geometry.path) : undefined
  const identity = `road:${environment}:${mode}:${night}:${repeat}`
  const tileIdentity = (key: string) => {
    const shore = shoreline?.get(key)
    // Junction or fork edits can change the markings of otherwise identical quads.
    const strips = edgeStrips && index.get(key)?.flatMap(edgeStrips)
    const items = index.get(key) ?? []
    return `${identity}:${JSON.stringify(shore)}:${JSON.stringify(strips)}${district?.key(items) ?? ''}${walks?.key(items) ?? ''}`
  }
  return new CachedBitmapTiles(index, (context, items, tile) => {
    walks?.paint(context, items, night, land, art.road.street)
    paintThemedRoadBase(context, items, geometry, theme)
    if (daylight) paintRoadShoulders(context, items, daylight.shoulder, loopLength, land)
    for (const quad of items) if (quad.terrainHeight) paintGradeShoulder(context, quad, environment, night)
    const paint = roadPatternPainter(context, art, repeat, night, { blendPattern, district })
    for (const quad of items) paint(quad)
    paintCircuitEdges?.(context, items)
    if (daylight) lightSurface(context, daylight, tile)
  }, BITMAP_TILE_LIMIT, MIN_ROAD_ZOOM, tileIdentity)
}

export function createKidsRoomFlyoverRoadTiles(geometry: TrackGeometry, night: boolean, zones?: SceneryZones): BakeableBitmapTiles | undefined {
  const environment = 'kids-room'
  const art = getEnvironmentBitmapArt(environment, night)
  return art && kidsRoomRoadTiles(geometry, art, { environment, night }, zones)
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
    // Approach shoulders have their own fill. A full-width edge base shows
    // through at independently antialiased joins in the asphalt.
    if (isBridgeMarking(p) || (p.kind === 'edge' && p.rampApproach)) continue
    if (p.kind === 'surface') {
      const spec = roadColorsForEnvironment(p.surface, environment)
      context.fillStyle = night ? spec.nightRoad : spec.road
      fillRoadPolygon(context, p.polygon)
    } else {
      paintBridgeCanvas(context, bridgePaintCommands(p, environment, night))
    }
  }
}

const BRIDGE_TEXTURE_CROSS_REPEAT = 48

/** Source rows run along the route. Use canonical along-road phase and
 * a shallow crop across the rim so grain and plate relief keep their scale. */
export function bridgeRimBitmapTransform(quad: RoadRibbonQuad, repeat: number, size: number): DOMMatrix2DInit | undefined {
  const dx = quad.to.x - quad.from.x
  const dy = quad.to.y - quad.from.y
  const length = Math.hypot(dx, dy)
  if (!(length > 0.001)) return undefined
  const tx = dx / length, ty = dy / length
  const phase = quad.from.distance % repeat
  return {
    a: tx * repeat / size, b: ty * repeat / size,
    c: -ty * BRIDGE_TEXTURE_CROSS_REPEAT / size, d: tx * BRIDGE_TEXTURE_CROSS_REPEAT / size,
    e: quad.from.x - tx * phase, f: quad.from.y - ty * phase,
  }
}

interface BridgeBitmapPainter {
  readonly context: CanvasRenderingContext2D
  readonly paintRoad: (quad: RoadRibbonQuad) => void
  readonly structure?: { readonly pattern: CanvasPattern; readonly size: number }
  readonly repeat: number
  readonly environment: TrackEnvironmentId
  readonly night: boolean
  readonly snow: boolean
}

function hasRaisedBridgeRim(primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>): boolean {
  return !primitive.rampApproach && !primitive.jump
}

function paintBridgeSurface(primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>, painter: BridgeBitmapPainter): void {
  if (!primitive.roadQuad) throw new Error('Bridge surface is missing its road texture quad')
  const { context, paintRoad, structure, repeat, environment, night } = painter
  const quad = primitive.roadQuad
  const raised = hasRaisedBridgeRim(primitive)
  const rims = raised || primitive.rampApproach ? bridgeRimPolygons(quad, raised) : [quad.edge]
  const palette = BRIDGE_THEMES[environment][night ? 'night' : 'day']
  context.fillStyle = `#${palette.edge.toString(16).padStart(6, '0')}`
  for (const rim of rims) fillRoadPolygon(context, rim)
  if (structure) {
    const transform = bridgeRimBitmapTransform(quad, repeat, structure.size)
    if (transform) {
      structure.pattern.setTransform(transform)
      context.fillStyle = structure.pattern
      for (const rim of rims) fillRoadPolygon(context, rim)
    }
  }
  paintRoad(quad)
  if (painter.snow && raised) paintBridgeSnow(painter, quad)
}

function paintBridgeSnow({ context, night, environment }: BridgeBitmapPainter, quad: RoadRibbonQuad): void {
  if (quad.surface === 'ice') return
  const berms = night ? paintNightSnowBerms : paintDaySnowBerms
  berms(context, [quad], environment)
}

function paintBridgeItem(primitive: BridgePrimitive, painter: BridgeBitmapPainter, complete: boolean): void {
  if (complete && primitive.kind !== 'surface' && !isBridgeMarking(primitive)) {
    if (painter.snow && primitive.kind === 'wall') {
      paintBridgeCanvas(painter.context, [snowRailCap(primitive.start, primitive.end, painter.environment, painter.night)])
    }
    return
  }
  if (primitive.kind === 'surface') paintBridgeSurface(primitive, painter)
  const { context, environment, night } = painter
  paintBridgeCanvas(context, bridgePaintCommands(primitive, environment, night, true))
}

function bridgeBitmapPoints(primitive: BridgePrimitive): readonly Vector2[] {
  if (!('polygon' in primitive)) return [primitive.start, primitive.end]
  if (primitive.kind !== 'surface' || !primitive.roadQuad) return primitive.polygon
  const quad = primitive.roadQuad
  return hasRaisedBridgeRim(primitive) ? bridgeRimPolygons(quad).flat() : quad.edge
}

function bridgeTiles(primitives: readonly BridgePrimitive[], geometry: TrackGeometry, art: EnvironmentBitmapArt, { environment, night, approach, complete = false, snow = false }: {
  environment: TrackEnvironmentId
  night: boolean
  approach: boolean
  complete?: boolean | undefined
  snow?: boolean | undefined
}): BakeableBitmapTiles | undefined {
  const items = complete ? primitives : bridgeBitmapPrimitives(primitives, approach)
  if (items.length === 0) return undefined
  const index = indexBitmapItems(items, bridgeBitmapPoints, complete ? BRIDGE_PIER_FOOT_RADIUS : 5)
  const repeat = roadTextureRepeat(geometry.path.totalLength, geometry.path.closed)
  const blendPattern = roadBlendPainter(repeat)
  return new CachedBitmapTiles(index, (context, visible, tile) => {
    const paintRoad = roadPatternPainter(context, art, repeat, night, { blendPattern })
    const source = art.bridge
    const structure = source ? { pattern: repeatPattern(context, source), size: source.width } : undefined
    const painter: BridgeBitmapPainter = { context, paintRoad, repeat, environment, night, snow, ...(structure ? { structure } : {}) }
    // A complete race pass first paints the structural underlay, side faces,
    // edge colors and opaque surface base. The texture overlay adds the raised
    // rim artwork while leaving the canonical drivable surface intact.
    if (complete) paintBridgeBase(context, visible, environment, night)
    // Preserve canonical surface, marking and wall painter order per tile.
    for (const p of visible) {
      paintBridgeItem(p, painter, complete)
    }
    if (art.daylight) lightSurface(context, art.daylight, tile)
  }, BITMAP_TILE_LIMIT, 0.18, `bridge:${environment}:${night}:${approach}:${complete}:${snow}:${repeat}`)
}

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

function appendUpperHillItems(items: TerrainBitmapItem[], surface: TrackGeometry['path']['terrainSurface'], roomRims: boolean): void {
  // The second boundary is the foot of the extra slope, not its summit.
  // Project onto both lower terraces and ground. Painting clips or covers
  // the projections to keep them on their intended receiving surfaces.
  const upperContours = surface.visualLevelTwoContours ?? []
  const lowerHeight = WORLD_ELEVATION.levelHeight
  const upperHeight = lowerHeight + lowerHeight
  const level = elevationLevelForHeight(upperHeight)
  if (roomRims) {
    for (const contour of upperContours) appendContourBanks(items, contour, 'hill-upper-bank')
  }
  for (const component of buildTerrainComponents(upperContours, 'hill')) {
    if (roomRims) {
      for (const triangle of tileTerrainComponent(component, TILE)) items.push({ kind: 'hill-mask', triangle, level })
    }
    for (const [kind, height] of [
      ['hill-upper-shadow', lowerHeight],
      ['hill-upper-ground-shadow', upperHeight],
    ] as const) {
      const projected = mapTerrainComponent(component, point => projectSunShadow(point, height))
      for (const triangle of tileTerrainComponent(projected, TILE)) items.push({ kind, triangle })
    }
  }
}

function appendSlopeFacets(items: TerrainBitmapItem[], facets: Extract<TerrainPrimitive, { kind: 'hill-slope' }>['facets'], level: number, includeMask: boolean): void {
  for (const facet of facets) {
    items.push({ kind: 'slope', ...facet, level })
    if (includeMask) items.push({ kind: 'hill-mask', triangle: facet.triangle, level })
  }
}

function appendHillPrimitives(items: TerrainBitmapItem[], surface: TrackGeometry['path']['terrainSurface'], part: 'all' | 'water' | 'hill', roomRims: boolean, regionalCache?: RegionalTerrainMeshCache): void {
  const hillPrimitives = part === 'water' || !surface.contours.some(contour => contour.kind === 'hill')
    ? []
    : buildTerrainPresentation(surface, 'full', regionalCache)
  for (const primitive of hillPrimitives) {
    if (primitive.kind === 'hill-slope') {
      const level = elevationLevelForHeight(primitive.height)
      appendSlopeFacets(items, primitive.facets, level, level > 1 && !roomRims)
      continue
    }
    if (roomRims || primitive.kind !== 'hill-plateau') continue
    const level = elevationLevelForHeight(primitive.height)
    if (level <= 1) continue
    for (const triangle of primitive.triangles) items.push({ kind: 'hill-mask', triangle, level })
  }
}

function appendContourBanks(items: TerrainBitmapItem[], contour: TrackGeometry['path']['terrainSurface']['contours'][number], kind: 'bank' | 'hill-bank' | 'hill-upper-bank'): void {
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
    appendContourBanks(items, contour, contour.kind === 'water' ? 'bank' : 'hill-bank')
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

export function terrainBitmapIndex(geometry: TrackGeometry, includeShadows = false, part: 'all' | 'water' | 'hill' = 'all', regionalCache?: RegionalTerrainMeshCache, theme?: Pick<RacePaintTheme, 'environment' | 'snow'>): Map<string, TerrainBitmapItem[]> {
  const surface = geometry.path.terrainSurface
  const items: TerrainBitmapItem[] = []
  const contours = surface.visualContours ?? surface.contours
  const roomRims = theme !== undefined && usesKidsRoomHillRims(theme)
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
    appendUpperHillItems(items, surface, roomRims)
    for (const segment of cliffShoreSegments(surface)) items.push({ kind: 'cliff-shore', segment })
  }
  appendHillPrimitives(items, surface, part, roomRims, regionalCache)
  return indexBitmapItems(items, item => 'segment' in item
    ? [item.segment.start, item.segment.end] : item.triangle, Math.max(WATER_SHALLOW_RADIUS, HILL_FIELD_PADDING) + 2)
}

/** Clip shallow water to its original triangles before composing the hills. */
export function paintTerrainBitmap(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], art: EnvironmentBitmapArt, { tile, night = false, snow = false, wet = false, environment = 'grass' }: {
  tile: GroundTile
  environment?: TrackEnvironmentId | undefined
  night?: boolean | undefined
  snow?: boolean | undefined
  wet?: boolean | undefined
}): void {
  paintWaterAndBanks(context, items, art, tile, { snow, night, environment })
  paintTerrainShadows(context, items, night)
  const faces = items.filter((item): item is ElevationFace => item.kind === 'slope' || item.kind === 'hill-mask')
  // A subtle contact shadow uses the same rounded bank as water; the
  // continuous field owns all interior rock and lighting transitions.
  paintHillContact(context, items)
  if (faces.length > 0) paintHillBitmap(context, faces, items, { art, tile, night, snow, wet, environment })
  paintCliffShore(context, items, art, night, snow)
  if (!snow && art.daylight) lightSurface(context, art.daylight, tile)
}

function paintTerrainShadows(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], night: boolean): void {
  // Project after water so cliffs also shade the shore and the shallows.
  // One combined path avoids double darkening on internal triangle edges.
  if (items.some(item => item.kind === 'hill-shadow' || item.kind === 'hill-upper-shadow' || item.kind === 'hill-upper-ground-shadow')) {
    context.save()
    context.beginPath()
    for (const item of items) {
      if (item.kind === 'hill-shadow' || item.kind === 'hill-upper-shadow' || item.kind === 'hill-upper-ground-shadow') {
        appendTriangle(context, item.triangle)
      }
    }
    context.fillStyle = night ? 'rgba(8,16,30,0.14)' : 'rgba(10,23,35,0.27)'
    context.filter = hillShadowFilter(context)
    context.fill()
    context.restore()
  }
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

interface TerrainTileOptions {
  part?: ('all' | 'water' | 'hill') | undefined
  limit?: number | undefined
  regionalCache?: RegionalTerrainMeshCache | undefined
  minimumZoom?: number | undefined
  night?: boolean | undefined
  environment?: TrackEnvironmentId | undefined
}

function terrainTiles(geometry: TrackGeometry, art: EnvironmentBitmapArt, theme?: RacePaintTheme, {
  part = 'all', limit = BITMAP_TILE_LIMIT, regionalCache, minimumZoom = 0.18, night = false, environment = 'grass',
}: TerrainTileOptions = {}): BakeableBitmapTiles {
  const paint = theme ?? { night, environment, snow: false, wet: false }
  const index = part === 'water' ? editorWaterIndex(geometry) : terrainBitmapIndex(geometry, Boolean(theme), part, regionalCache, paint)
  return new CachedBitmapTiles(index, (context, items, tile) => {
    paintTerrainBitmap(context, items, art, { tile, ...paint })
  }, limit, minimumZoom, `terrain:${paint.environment}:${paint.night}:${Boolean(paint.snow)}:${Boolean(paint.wet)}`)
}

// Water does not depend on road grade. Editor road changes only rebuild the
// road/bridge passes and the hill pass (whose slope does depend on roads).
export function createEditorWaterBitmapTiles(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, limit: number): BakeableBitmapTiles | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  return art ? new CoarseTerrainBitmapTiles(terrainTiles(geometry, art, undefined, { part: 'water', limit, regionalCache: undefined, minimumZoom: 0, night, environment }), limit) : undefined
}

export function createEditorHillBitmapTiles(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, limit: number, regionalCache?: RegionalTerrainMeshCache): BakeableBitmapTiles | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  return art ? new CoarseTerrainBitmapTiles(terrainTiles(geometry, art, undefined, { part: 'hill', limit, regionalCache, minimumZoom: 0, night, environment }), limit) : undefined
}

export function createEditorRoadBitmapLayers(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, shadowMode: TrackShadowMode, zones?: SceneryZones): Omit<EnvironmentBitmapLayers, 'terrain'> | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  if (!art) return undefined
  const bridge = buildBridgePresentation(geometry, shadowMode)
  return {
    road: roadTiles(geometry, art, { night, environment }, 'editor', zones),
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

export function createMeadowBitmapLayers(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, shadowMode: TrackShadowMode = 'terrain', zones?: SceneryZones): EnvironmentBitmapLayers | undefined {
  const art = getEnvironmentBitmapArt(environment, night)
  if (!art) return undefined
  const bridge = buildBridgePresentation(geometry, shadowMode)
  return {
    road: roadTiles(geometry, art, { night, environment }, 'overlay', zones),
    terrain: terrainTiles(geometry, art, undefined, { part: 'all', limit: BITMAP_TILE_LIMIT, regionalCache: undefined, minimumZoom: 0.18, night, environment }),
    bridgeApproach: bridgeTiles(bridge, geometry, art, { environment, night, approach: true }),
    bridgeDeck: bridgeTiles(bridge, geometry, art, { environment, night, approach: false }),
  }
}

/** Complete immutable race passes. Walls keep their own depth. */
export interface RaceBitmapLayers extends EnvironmentBitmapLayers {
  readonly bridgeWalls: BakeableBitmapTiles | undefined
}

export function createRaceBitmapLayers(geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, surface: SurfaceWeathering = 'none', zones?: SceneryZones): RaceBitmapLayers | undefined {
  const loaded = getEnvironmentBitmapArt(environment, night)
  if (!loaded) return undefined
  const snow = surface === 'snow'
  const art = surface === 'none' ? loaded : { ...loaded, daylight: undefined }
  const theme = { environment, night, snow, wet: surface === 'wet' }
  const passes = bridgeRenderPasses(buildBridgePresentation(geometry))
  return {
    road: roadTiles(geometry, art, theme, 'race', zones),
    terrain: terrainTiles(geometry, art, theme),
    bridgeApproach: bridgeTiles([...passes.underlay, ...passes.rampApproach], geometry, art, { environment, night, approach: true, complete: true }),
    bridgeDeck: bridgeTiles(passes.deck, geometry, art, { environment, night, approach: false, complete: true, snow }),
    bridgeWalls: bridgeTiles(passes.walls, geometry, art, { environment, night, approach: false, complete: true, snow }),
  }
}

export function drawBitmapTiles(context: CanvasRenderingContext2D, tiles: BitmapTiles, view: GroundViewport): void {
  for (const tile of tiles.visible(view)) {
    context.drawImage(tiles.image(tile), tile.x * TILE, tile.y * TILE)
  }
}
