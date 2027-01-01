import type { TerrainRates } from './terrainElevation'
import type { SurfaceWeathering } from '@/domain/race/weather'
import Phaser from 'phaser'
import { junctionMarkingMask } from '@/presentation/crossingPresentation'
import { kidsRoomRoadDash, roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { isGroundLevelAsphalt, usesCircuitEdgePaint } from '@/presentation/environments/circuitEdgePaint'
import type { PlaceCone } from '@/presentation/courseCones'
import { buildRoadDecorations, type DecorationMark, roadDecorationReplacesStripe } from '@/presentation/roadDecorations'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import {
  boundsVisible,
  renderRaceRoadRibbon,
  renderRoadRibbon,
  validBounds,
} from '@/phaser/rendering/roadRibbonRenderer'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from '@/presentation/environments/groundTexture'
import type { Track, TrackPoint, Vector2 } from '@/domain/model'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { ROAD_MARKINGS_DEPTH, type MeadowBitmapRenderer } from '@/phaser/rendering/meadowBitmapRenderer'
import { createRaceBitmapAtlas } from '@/phaser/rendering/raceBitmapAtlas'
import { raceBoundsVisibility, validRaceViewport } from '@/phaser/rendering/raceTileVisibility'
import { chunkSpatialItems, collectNearbyBatches, type StaticWorldBatch, updateVisibleGraphics } from '@/phaser/rendering/raceTerrainChunks'
import {
  buildCurbSegments,
  buildStartLineTiles,
  renderCurbSegments,
  renderCurbs,
  renderStartGridPreview,
  renderStartLineTiles,
} from '@/phaser/rendering/curbRenderer'
import {
  renderBridgeDeck,
  renderBridgeSideWalls,
  renderBridgeUnderlay,
} from '@/phaser/rendering/bridgeRenderer'
import {
  buildLampPosts,
  renderLampPosts,
} from '@/phaser/rendering/lampPostRenderer'
import { buildRoadTransitionCues, paintRoadTransitionCue, renderRoadTransitions } from '@/phaser/rendering/trackCues'
export { renderRecoveryCheckpoints } from '@/phaser/rendering/trackCues'

let nextToyCurbTexture = 0

function color(value: string): number {
  return Phaser.Display.Color.HexStringToColor(value).color
}

export function renderTrackGeometry(
  graphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
  night: boolean,
  showGridPreview = false,
  environmentId: TrackEnvironmentId = 'grass',
): void {
  renderTrackGeometryBase(graphics, geometry, night, environmentId)
  renderTrackGeometryStructureUnderlay(graphics, geometry, night, environmentId)
  if (showGridPreview) {
    renderTrackStartGridPreview(graphics, geometry)
  }
  renderBridgeDeck(graphics, geometry, night, { shadowMode: 'terrain', rampApproachGraphics: graphics, environment: environmentId })
  renderBridgeSideWalls(graphics, geometry, night, { shadowMode: 'terrain', environment: environmentId })
  renderLampPosts(graphics, buildLampPosts(geometry), night)
}

export function renderTrackStartGridPreview(
  graphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
): void {
  if (geometry.finish || !geometry.path.closed) return
  renderStartGridPreview(graphics, geometry.path, {
    ratio: geometry.start.ratio,
    reversed: geometry.start.reversed,
  })
}

export function renderTrackGeometryBase(
  graphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
  night: boolean,
  environmentId: TrackEnvironmentId = 'grass',
  { markings = graphics, points = [] }: {
    readonly markings?: Phaser.GameObjects.Graphics
    readonly points?: readonly TrackPoint[]
  } = {},
): void {
  renderRoadRibbon(graphics, geometry.path, geometry.ribbon, night, { environmentId })
  renderTrackGeometryMarkings(markings, geometry, night, environmentId, { points })
}

type UpdateRaceTrack = (view: GroundViewport, paddedViewport?: WorldBounds, inView?: (bounds: WorldBounds) => boolean) => void

export type RaceTrackVisibility = UpdateRaceTrack & {
  readonly bitmap?: MeadowBitmapRenderer
  readonly refresh?: UpdateRaceTrack
}

function fitsStaticCurbTexture(width: number, height: number, allocatedPixels: number): boolean {
  return width > 0 && height > 0 && width <= 2048 && height <= 2048 &&
    allocatedPixels + width * height <= 8 * 1024 * 1024
}

const MARKING_PADDING = 8

function createMarkingBatches(scene: Phaser.Scene, markingsDepth: number, exactCull: boolean) {
  const batches: StaticWorldBatch[] = []
  const paddedBatches: StaticWorldBatch[] = []
  const batchGraphics = (bounds: WorldBounds, padded = false) => {
    const graphics = scene.add.graphics().setDepth(markingsDepth)
    const target = padded ? paddedBatches : batches
    if (validBounds(bounds)) target.push({ graphics, bounds })
    return graphics
  }
  const chunks = <T>(items: readonly T[], pointsOf: (item: T) => readonly Vector2[], size = batchSize(items.length, exactCull)) =>
    chunkSpatialItems(items, pointsOf, size, MARKING_PADDING)
  return { batches, paddedBatches, batchGraphics, chunks, scene, markingsDepth }
}

// A dash spans three path samples. Small groups keep offscreen strokes out
// of a phone viewport, while the cap bounds display objects on long stages.
const MIN_MARKINGS_PER_BATCH = 16
const MIN_EXACT_MARKINGS_PER_BATCH = 8
const MAX_MARKING_BATCHES = 64
const batchSize = (count: number, exactCull: boolean) => Math.max(exactCull ? MIN_EXACT_MARKINGS_PER_BATCH : MIN_MARKINGS_PER_BATCH, Math.ceil(count / MAX_MARKING_BATCHES))

function addCurbBatches(markings: ReturnType<typeof createMarkingBatches>, geometry: TrackGeometry,
  night: boolean, environmentId: TrackEnvironmentId, bitmapRoad: boolean): void {
  const { paddedBatches, batchGraphics, scene, markingsDepth, chunks } = markings
  const bakeToyCurbs = bitmapRoad && environmentId === 'kids-room'
  const beveled = bitmapRoad && !geometry.path.splits?.length
  const staticCurbTextures: string[] = []
  let staticCurbTexturePixels = 0
  if (bakeToyCurbs) {
    scene.events.once('shutdown', () => {
      for (const texture of staticCurbTextures) scene.textures.remove(texture)
    })
  }
  const curbs = buildCurbSegments(geometry.path)
  const curbBatchSize = bakeToyCurbs ? MIN_MARKINGS_PER_BATCH : undefined
  for (const { items: batch, bounds } of chunks(curbs, curb => [curb.start, curb.end], curbBatchSize)) {
    if (!bakeToyCurbs) {
      renderCurbSegments(batchGraphics(bounds), batch, night, environmentId, beveled)
      continue
    }
    const width = Math.ceil(bounds.right - bounds.left)
    const height = Math.ceil(bounds.bottom - bounds.top)
    const pixels = width * height
    if (fitsStaticCurbTexture(width, height, staticCurbTexturePixels)) {
      const graphics = scene.add.graphics()
      const texture = `race-toy-curbs-${++nextToyCurbTexture}`
      try {
        graphics.translateCanvas(-bounds.left, -bounds.top)
        renderCurbSegments(graphics, batch, night, environmentId)
        graphics.generateTexture(texture, width, height)
      } finally {
        graphics.destroy()
      }
      if (!scene.textures.exists(texture)) throw new Error('Could not create static toy curb texture')
      staticCurbTextures.push(texture)
      staticCurbTexturePixels += pixels
      const image = scene.add.image(bounds.left, bounds.top, texture).setOrigin(0).setDepth(markingsDepth)
      // Toy curb sprites retain their existing padded visibility window.
      paddedBatches.push({ graphics: image, bounds })
    } else {
      renderCurbSegments(batchGraphics(bounds, true), batch, night, environmentId, beveled)
    }
  }
}

export function renderRaceTrackGeometryBase(
  scene: Phaser.Scene,
  geometry: TrackGeometry,
  night: boolean,
  environmentId: TrackEnvironmentId = 'grass',
  { surface = 'none', track, motion, rates, placeCone }: {
    readonly placeCone?: PlaceCone | undefined
    readonly rates?: TerrainRates | undefined
    readonly motion?: boolean | undefined
    readonly surface?: SurfaceWeathering
    readonly track?: Pick<Track, 'points' | 'environmentId' | 'cityscapeAppearance' | 'desertAppearance' | 'kidsRoomAppearance'>
  } = {},
): RaceTrackVisibility | undefined {
  const points = track?.points ?? []
  const roadZones = track ? activeSceneryZones(track) : undefined
  const bitmap = createRaceBitmapAtlas(scene, geometry, night, environmentId, { surface, roadZones, motion, rates })
  const markingsDepth = bitmap ? ROAD_MARKINGS_DEPTH : WORLD_RENDER_DEPTH.road
  // Complete atlas tiles include shoulders, road base and textured fill.
  // Only the untextured fallback needs the original ribbon graphics.
  const updateVisibility = bitmap ? undefined : renderRaceRoadRibbon(scene, geometry.path, geometry.ribbon, night, { environmentId, wet: surface === 'wet' })
  if (!bitmap && !updateVisibility) {
    const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.road)
    renderRoadRibbon(graphics, geometry.path, geometry.ribbon, night, { environmentId, wet: surface === 'wet' })
    renderTrackGeometryMarkings(graphics, geometry, night, environmentId, { points, placeCone })
    renderRoadTransitions(graphics, geometry.path, night)
    return undefined
  }

  // Preserve paint order while keeping off-screen markings out of the draw list.
  const markings = createMarkingBatches(scene, markingsDepth, bitmap !== undefined)
  addCurbBatches(markings, geometry, night, environmentId, bitmap !== undefined)
  const circuitPaint = usesCircuitEdgePaint(environmentId)
  addRoadPaintBatches(markings, geometry, points, { night, environmentId, circuitPaint, placeCone })
  if (bitmap) {
    renderTrackMarkers(geometry, night, markings.batchGraphics)
  } else {
    const graphics = scene.add.graphics().setDepth(markingsDepth)
    renderTrackMarkers(geometry, night, () => graphics)
  }
  addRoadTransitionBatches(markings, geometry.path, night)
  return raceVisibility(bitmap, markings, updateVisibility)
}

function raceVisibility(
  bitmap: MeadowBitmapRenderer | undefined, markings: ReturnType<typeof createMarkingBatches>, updateVisibility: UpdateRaceTrack | undefined,
): RaceTrackVisibility {
  const refresh = bitmap && atlasMarkingVisibility(bitmap, markings.batches)
  const update: UpdateRaceTrack = (view, paddedViewport, inView) => {
    updateVisibility?.(view, paddedViewport)
    refresh?.(view, paddedViewport, inView)
    const viewport = paddedViewport ?? groundViewportBounds(view)
    const paddedBatches = bitmap ? markings.paddedBatches : markings.batches
    updateVisibleGraphics(paddedBatches, bounds => boundsVisible(bounds, viewport))
  }
  return bitmap && refresh ? Object.assign(update, { bitmap, refresh }) : update
}

function atlasMarkingVisibility(bitmap: MeadowBitmapRenderer, batches: readonly StaticWorldBatch[]): UpdateRaceTrack {
  const nearby: StaticWorldBatch[] = []
  let previous: WorldBounds | undefined
  return (view, window, inView = raceBoundsVisibility(view)) => {
    bitmap.render(view, window)
    // The scene keeps this padded window until the camera leaves it. A direct
    // refresh without a window must also restore previously hidden batches.
    if (!window || !validBounds(window) || !validRaceViewport(view)) {
      previous = undefined
      updateVisibleGraphics(batches, inView)
      return
    }
    if (!previous || previous.left !== window.left || previous.right !== window.right ||
        previous.top !== window.top || previous.bottom !== window.bottom) {
      collectNearbyBatches(batches, window, nearby)
      previous = { ...window }
    }
    updateVisibleGraphics(nearby, inView)
  }
}

function addRoadPaintBatches(markings: ReturnType<typeof createMarkingBatches>, geometry: TrackGeometry,
  points: readonly TrackPoint[], { night, environmentId, circuitPaint, placeCone }: {
    night: boolean; environmentId: TrackEnvironmentId; circuitPaint: boolean; placeCone?: PlaceCone | undefined
  }): void {
  const { batchGraphics, chunks } = markings
  const stripes = buildRoadStripes(geometry.path, points, environmentId, circuitPaint)
  for (const { items, bounds } of chunks(stripes, stripe => [stripe.previous, stripe.current])) {
    const graphics = batchGraphics(bounds)
    for (const { previous, current } of items) renderStripe(graphics, previous, current, night, environmentId)
  }
  const decorations = buildRoadDecorations(geometry, points, night, placeCone)
  const corners = ({ bounds }: DecorationMark) => [
    { x: bounds.left, y: bounds.top },
    { x: bounds.right, y: bounds.bottom },
  ]
  for (const { items, bounds } of chunks(decorations, corners)) {
    paintRoadDecorations(batchGraphics(bounds), items)
  }
}

function addRoadTransitionBatches(markings: ReturnType<typeof createMarkingBatches>, path: RoadPath, night: boolean): void {
  const transitionCues = buildRoadTransitionCues(path, night)
  const cueBoundsPoints = ({ center, span }: typeof transitionCues[number]): readonly [Vector2, Vector2] => {
    // Gates can widen on bends. Include the longest arrow or slash offset
    // in any orientation, with the batch padding covering stroke widths.
    const radius = Math.hypot(Math.max(Math.abs(span.min), Math.abs(span.max)), 8)
    return [{ x: center.x - radius, y: center.y - radius }, { x: center.x + radius, y: center.y + radius }]
  }
  for (const { items, bounds } of markings.chunks(transitionCues, cueBoundsPoints)) {
    const graphics = markings.batchGraphics(bounds)
    for (const cue of items) paintRoadTransitionCue(graphics, cue)
  }
}

export function renderTrackGeometryStructureUnderlay(
  graphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
  night: boolean,
  environmentId: TrackEnvironmentId = 'grass',
): void {
  renderBridgeUnderlay(graphics, geometry, night, { shadowMode: 'terrain', environment: environmentId })
}

function renderTrackGeometryMarkings(
  graphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
  night: boolean,
  environmentId: TrackEnvironmentId,
  { points, placeCone }: { points: readonly TrackPoint[]; placeCone?: PlaceCone | undefined },
): void {
  const { path } = geometry
  renderCurbs(graphics, path, night, environmentId)
  for (const { previous, current } of buildRoadStripes(path, points, environmentId, usesCircuitEdgePaint(environmentId))) {
    renderStripe(graphics, previous, current, night, environmentId)
  }
  paintRoadDecorations(graphics, buildRoadDecorations(geometry, points, night, placeCone))
  renderTrackMarkers(geometry, night, () => graphics)
}

function paintRoadDecorations(graphics: Phaser.GameObjects.Graphics, decorations: readonly DecorationMark[]): void {
  for (const { polygons } of decorations) {
    for (const polygon of polygons) paintDecorationPolygon(graphics, polygon)
  }
}

const QUAD_VERTICES = 4

function paintDecorationPolygon(graphics: Phaser.GameObjects.Graphics, { points, color, alpha }: DecorationMark['polygons'][number]): void {
  const [a, b, c, d] = points
  if (!a || !b || !c) return
  graphics.fillStyle(color, alpha)
  // Decoration quads are convex. Submit triangles directly so recurring strips
  // and bars skip Phaser's WebGL path tessellation during frame rendering.
  if (points.length <= QUAD_VERTICES) {
    graphics.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y)
    if (d) graphics.fillTriangle(a.x, a.y, c.x, c.y, d.x, d.y)
    return
  }
  graphics.beginPath()
  graphics.moveTo(a.x, a.y)
  for (const point of points.slice(1)) graphics.lineTo(point.x, point.y)
  graphics.closePath()
  graphics.fillPath()
}

function buildRoadStripes(path: RoadPath, points: readonly TrackPoint[], environmentId: TrackEnvironmentId, circuitPaint: boolean) {
  const stripes = sectionStripes(path, points, environmentId)
  for (const arm of path.splits ?? []) stripes.push(...sectionStripes(arm.path, [], environmentId, true))
  return circuitPaint ? stripes.filter(({ previous }) => !isGroundLevelAsphalt(previous)) : stripes
}

const JUNCTION_CLEARANCE = 20
function sectionStripes(path: RoadPath, points: readonly TrackPoint[], environmentId: TrackEnvironmentId, branch = false) {
  const count = path.closed ? path.points.length : path.points.length - 1
  const blocked = junctionMarkingMask(path)
  const stripes = []
  for (let index = 0; index < count; index += 3) {
    if (branch && Math.min(index, count - index) < JUNCTION_CLEARANCE) continue
    if (path.splits?.some(arm => Math.min(Math.abs(index - arm.entryIndex), Math.abs(index - arm.exitIndex)) < JUNCTION_CLEARANCE)) continue
    const previous = path.points[index]
    const current = path.points[(index + 1) % path.points.length]
    if (previous && current && !roadDecorationReplacesStripe(previous, points) &&
        !blocked(previous, current, stripeStyle(previous, environmentId).width)) {
      stripes.push({ previous, current })
    }
  }
  return stripes
}

function stripeStyle({ surface }: RoadPath['points'][number], environmentId: TrackEnvironmentId) {
  if (environmentId === 'kids-room') return kidsRoomRoadDash(surface)
  return surface === 'street' ? { width: 2.2, alpha: .78 } : { width: 1.5, alpha: .45 }
}

function renderStripe(graphics: Phaser.GameObjects.Graphics, previous: RoadPath['points'][number], current: RoadPath['points'][number], night: boolean, environmentId: TrackEnvironmentId): void {
  const spec = roadColorsForEnvironment(previous.surface, environmentId)
  const { width, alpha } = stripeStyle(previous, environmentId)
  graphics.lineStyle(width, color(night ? spec.nightStripe : spec.stripe), alpha)
  graphics.beginPath()
  graphics.moveTo(previous.x, previous.y)
  graphics.lineTo(current.x, current.y)
  graphics.strokePath()
}

const STAGE_GATE_HALF_WIDTH = 30
const STAGE_GATE_STROKE = 6

function renderTrackMarkers(geometry: TrackGeometry, night: boolean, graphicsFor: (bounds: WorldBounds) => Phaser.GameObjects.Graphics): void {
  const tiles = buildStartLineTiles(geometry.path, geometry.start.ratio)
  // The sampled checker span can widen on bends. Cull its actual corners,
  // and give distant stage endpoints separate bounds in atlas races.
  for (const { items, bounds } of chunkSpatialItems(tiles, tile => tile.points, MIN_MARKINGS_PER_BATCH, MARKING_PADDING)) {
    renderStartLineTiles(graphicsFor(bounds), items, night)
  }
  if (geometry.finish) {
    for (const [marker, markerColor] of [[geometry.start, 0x38df9b], [geometry.finish, 0xffd45c]] as const) {
      const dx = -marker.tangent.y * STAGE_GATE_HALF_WIDTH
      const dy = marker.tangent.x * STAGE_GATE_HALF_WIDTH
      const from = { x: marker.position.x - dx, y: marker.position.y - dy }
      const to = { x: marker.position.x + dx, y: marker.position.y + dy }
      const graphics = graphicsFor({
        left: Math.min(from.x, to.x) - MARKING_PADDING, top: Math.min(from.y, to.y) - MARKING_PADDING,
        right: Math.max(from.x, to.x) + MARKING_PADDING, bottom: Math.max(from.y, to.y) + MARKING_PADDING,
      })
      graphics.lineStyle(STAGE_GATE_STROKE, markerColor, 1)
      graphics.beginPath()
      graphics.moveTo(from.x, from.y)
      graphics.lineTo(to.x, to.y)
      graphics.strokePath()
    }
  }
}
