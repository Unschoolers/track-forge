import type { SurfaceWeathering } from '@/domain/race/weather'
import Phaser from 'phaser'
import { junctionMarkingMask } from '@/presentation/crossingPresentation'
import { kidsRoomRoadDash, roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { isGroundLevelAsphalt, usesCircuitEdgePaint } from '@/presentation/environments/circuitEdgePaint'
import { buildRoadDecorations, type DecorationMark, roadDecorationReplacesStripe } from '@/presentation/roadDecorations'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import {
  boundsVisible,
  renderRaceRoadRibbon,
  renderRoadRibbon,
  type UpdateRoadRibbonVisibility,
} from '@/phaser/rendering/roadRibbonRenderer'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from '@/presentation/environments/groundTexture'
import type { Track, TrackPoint, Vector2 } from '@/domain/model'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { ROAD_MARKINGS_DEPTH, type MeadowBitmapRenderer } from '@/phaser/rendering/meadowBitmapRenderer'
import { createRaceBitmapAtlas } from '@/phaser/rendering/raceBitmapAtlas'
import { raceBoundsVisibility } from '@/phaser/rendering/raceTileVisibility'
import {
  buildCurbSegments,
  renderCurbSegments,
  renderCurbs,
  renderStartGridPreview,
  renderStartLine,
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
  renderTrackGeometryMarkings(markings, geometry, night, environmentId, points)
}

export type RaceTrackVisibility = UpdateRoadRibbonVisibility & {
  readonly bitmap?: MeadowBitmapRenderer
  readonly refresh?: UpdateRoadRibbonVisibility
}

function fitsStaticCurbTexture(width: number, height: number, allocatedPixels: number): boolean {
  return width > 0 && height > 0 && width <= 2048 && height <= 2048 &&
    allocatedPixels + width * height <= 8 * 1024 * 1024
}

function createMarkingBatches(scene: Phaser.Scene, markingsDepth: number, exactCull: boolean) {
  const batches: { drawable: { visible: boolean; setVisible(visible: boolean): unknown }; bounds: WorldBounds }[] = []
  const paddedBatches: typeof batches = []
  const addBatch = <T>(
    items: readonly T[],
    endpoints: (item: T) => readonly [Vector2, Vector2],
    paint: (graphics: Phaser.GameObjects.Graphics) => void,
    padded = false,
  ) => {
    const graphics = scene.add.graphics().setDepth(markingsDepth)
    paint(graphics)
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const item of items) {
      for (const point of endpoints(item)) {
        left = Math.min(left, point.x)
        top = Math.min(top, point.y)
        right = Math.max(right, point.x)
        bottom = Math.max(bottom, point.y)
      }
    }
    const target = padded ? paddedBatches : batches
    target.push({ drawable: graphics, bounds: {
      left: left - 8, top: top - 8, right: right + 8, bottom: bottom + 8,
    } })
  }
  return { batches, paddedBatches, addBatch, scene, markingsDepth, batchSize: (count: number) => batchSize(count, exactCull) }
}

// A dash spans three path samples. Small groups keep offscreen strokes out
// of a phone viewport, while the cap bounds display objects on long stages.
const MIN_MARKINGS_PER_BATCH = 16
const MIN_EXACT_MARKINGS_PER_BATCH = 8
const MAX_MARKING_BATCHES = 64
const batchSize = (count: number, exactCull: boolean) => Math.max(exactCull ? MIN_EXACT_MARKINGS_PER_BATCH : MIN_MARKINGS_PER_BATCH, Math.ceil(count / MAX_MARKING_BATCHES))

function addCurbBatches(markings: ReturnType<typeof createMarkingBatches>, geometry: TrackGeometry,
  night: boolean, environmentId: TrackEnvironmentId, bitmapRoad: boolean): void {
  const { paddedBatches, addBatch, scene, markingsDepth, batchSize } = markings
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
  const renderCurbBatch = (batch: typeof curbs) => {
    addBatch(batch, curb => [curb.start, curb.end], graphics => renderCurbSegments(graphics, batch, night, environmentId, beveled), bakeToyCurbs)
  }
  const curbBatchSize = bakeToyCurbs ? 16 : batchSize(curbs.length)
  for (let i = 0; i < curbs.length; i += curbBatchSize) {
    const batch = curbs.slice(i, i + curbBatchSize)
    if (!bakeToyCurbs) {
      renderCurbBatch(batch)
      continue
    }
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const curb of batch) {
      left = Math.min(left, curb.start.x, curb.end.x)
      top = Math.min(top, curb.start.y, curb.end.y)
      right = Math.max(right, curb.start.x, curb.end.x)
      bottom = Math.max(bottom, curb.start.y, curb.end.y)
    }
    const bounds = { left: left - 8, top: top - 8, right: right + 8, bottom: bottom + 8 }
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
      paddedBatches.push({ drawable: image, bounds })
    } else {
      renderCurbBatch(batch)
    }
  }
}

export function renderRaceTrackGeometryBase(
  scene: Phaser.Scene,
  geometry: TrackGeometry,
  night: boolean,
  environmentId: TrackEnvironmentId = 'grass',
  { surface = 'none', track }: {
    readonly surface?: SurfaceWeathering
    readonly track?: Pick<Track, 'points' | 'environmentId' | 'cityscapeAppearance' | 'desertAppearance' | 'kidsRoomAppearance'>
  } = {},
): RaceTrackVisibility | undefined {
  const points = track?.points ?? []
  const roadZones = track ? activeSceneryZones(track) : undefined
  const bitmap = createRaceBitmapAtlas(scene, geometry, night, environmentId, { surface, roadZones })
  const markingsDepth = bitmap ? ROAD_MARKINGS_DEPTH : WORLD_RENDER_DEPTH.road
  // Complete atlas tiles include shoulders, road base and textured fill.
  // Only the untextured fallback needs the original ribbon graphics.
  const updateVisibility = bitmap ? undefined : renderRaceRoadRibbon(scene, geometry.path, geometry.ribbon, night, { environmentId, wet: surface === 'wet' })
  if (!bitmap && !updateVisibility) {
    const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.road)
    renderRoadRibbon(graphics, geometry.path, geometry.ribbon, night, { environmentId, wet: surface === 'wet' })
    renderTrackGeometryMarkings(graphics, geometry, night, environmentId, points)
    renderRoadTransitions(graphics, geometry.path, night)
    return undefined
  }

  // Preserve paint order while keeping off-screen markings out of the draw list.
  const markings = createMarkingBatches(scene, markingsDepth, bitmap !== undefined)
  addCurbBatches(markings, geometry, night, environmentId, bitmap !== undefined)
  const circuitPaint = usesCircuitEdgePaint(environmentId)
  addRoadPaintBatches(markings, geometry, points, { night, environmentId, circuitPaint })
  const graphics = scene.add.graphics().setDepth(markingsDepth)
  renderTrackMarkers(graphics, geometry, night)
  addRoadTransitionBatches(markings, geometry.path, night)
  const cullMarkings = (view: GroundViewport): void => {
    const visibleInCamera = raceBoundsVisibility(view)
    for (const { drawable, bounds } of markings.batches) {
      const visible = visibleInCamera(bounds)
      if (drawable.visible !== visible) drawable.setVisible(visible)
    }
  }
  const refresh: UpdateRoadRibbonVisibility = (view, paddedViewport) => {
    bitmap?.render(view, paddedViewport)
    cullMarkings(view)
  }
  const update: UpdateRoadRibbonVisibility = (view, paddedViewport) => {
    updateVisibility?.(view, paddedViewport)
    if (bitmap) refresh(view, paddedViewport)
    const viewport = paddedViewport ?? groundViewportBounds(view)
    const paddedBatches = bitmap ? markings.paddedBatches : markings.batches
    for (const { drawable, bounds } of paddedBatches) {
      const visible = boundsVisible(bounds, viewport)
      if (drawable.visible !== visible) drawable.setVisible(visible)
    }
  }
  return bitmap ? Object.assign(update, { bitmap, refresh }) : update
}

function addRoadPaintBatches(markings: ReturnType<typeof createMarkingBatches>, geometry: TrackGeometry,
  points: readonly TrackPoint[], { night, environmentId, circuitPaint }: { night: boolean; environmentId: TrackEnvironmentId; circuitPaint: boolean }): void {
  const { addBatch, batchSize } = markings
  const stripes = buildRoadStripes(geometry.path, points, environmentId, circuitPaint)
  const stripeBatchSize = batchSize(stripes.length)
  for (let i = 0; i < stripes.length; i += stripeBatchSize) {
    const batch = stripes.slice(i, i + stripeBatchSize)
    addBatch(batch, stripe => [stripe.previous, stripe.current], graphics => {
      for (const { previous, current } of batch) renderStripe(graphics, previous, current, night, environmentId)
    })
  }
  const decorations = buildRoadDecorations(geometry, points, night)
  const decorationBatchSize = batchSize(decorations.length)
  for (let i = 0; i < decorations.length; i += decorationBatchSize) {
    const batch = decorations.slice(i, i + decorationBatchSize)
    addBatch(batch, ({ bounds }) => [
      { x: bounds.left, y: bounds.top },
      { x: bounds.right, y: bounds.bottom },
    ], target => paintRoadDecorations(target, batch))
  }
}

function addRoadTransitionBatches(markings: ReturnType<typeof createMarkingBatches>, path: RoadPath, night: boolean): void {
  const transitionCues = buildRoadTransitionCues(path, night)
  const transitionBatchSize = markings.batchSize(transitionCues.length)
  const cueBoundsPoints = ({ center, span }: typeof transitionCues[number]): readonly [Vector2, Vector2] => {
    // Gates can widen on bends. Include the longest arrow or slash offset
    // in any orientation, with the batch padding covering stroke widths.
    const radius = Math.hypot(Math.max(Math.abs(span.min), Math.abs(span.max)), 8)
    return [{ x: center.x - radius, y: center.y - radius }, { x: center.x + radius, y: center.y + radius }]
  }
  for (let index = 0; index < transitionCues.length; index += transitionBatchSize) {
    const batch = transitionCues.slice(index, index + transitionBatchSize)
    markings.addBatch(batch, cueBoundsPoints, target => {
      for (const cue of batch) paintRoadTransitionCue(target, cue)
    })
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
  points: readonly TrackPoint[],
): void {
  const { path } = geometry
  renderCurbs(graphics, path, night, environmentId)
  for (const { previous, current } of buildRoadStripes(path, points, environmentId, usesCircuitEdgePaint(environmentId))) {
    renderStripe(graphics, previous, current, night, environmentId)
  }
  paintRoadDecorations(graphics, buildRoadDecorations(geometry, points, night))
  renderTrackMarkers(graphics, geometry, night)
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

function renderTrackMarkers(graphics: Phaser.GameObjects.Graphics, geometry: TrackGeometry, night: boolean): void {
  const { path } = geometry
  renderStartLine(graphics, path, night, geometry.start.ratio)
  if (geometry.finish) {
    for (const [marker, markerColor] of [[geometry.start, 0x38df9b], [geometry.finish, 0xffd45c]] as const) {
      const normal = { x: -marker.tangent.y, y: marker.tangent.x }
      const halfWidth = 30
      graphics.lineStyle(6, markerColor, 1)
      graphics.beginPath()
      graphics.moveTo(marker.position.x - normal.x * halfWidth, marker.position.y - normal.y * halfWidth)
      graphics.lineTo(marker.position.x + normal.x * halfWidth, marker.position.y + normal.y * halfWidth)
      graphics.strokePath()
    }
  }
}
