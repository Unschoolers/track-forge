import Phaser from 'phaser'
import { roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { junctionMarkingMask } from '@/phaser/rendering/crossingRenderer'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import {
  boundsVisible,
  renderRaceRoadRibbon,
  renderRoadRibbon,
  type UpdateRoadRibbonVisibility,
} from '@/phaser/rendering/roadRibbonRenderer'
import { groundViewportBounds, type WorldBounds } from '@/presentation/environments/groundTexture'
import type { Vector2 } from '@/domain/model'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { ROAD_MARKINGS_DEPTH, type MeadowBitmapRenderer } from '@/phaser/rendering/meadowBitmapRenderer'
import { createRaceBitmapAtlas } from '@/phaser/rendering/raceBitmapAtlas'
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
  if (geometry.finish) return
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
  markings: Phaser.GameObjects.Graphics = graphics,
): void {
  renderRoadRibbon(graphics, geometry.path, geometry.ribbon, night, environmentId)
  renderTrackGeometryMarkings(markings, geometry, night, environmentId)
  for (const cue of buildRoadTransitionCues(geometry.path, night)) {
    if (cue.kind === 'jump-lip') paintRoadTransitionCue(markings, cue)
  }
}

export type RaceTrackVisibility = UpdateRoadRibbonVisibility & { readonly bitmap?: MeadowBitmapRenderer }

function fitsStaticCurbTexture(width: number, height: number, allocatedPixels: number): boolean {
  return width > 0 && height > 0 && width <= 2048 && height <= 2048 &&
    allocatedPixels + width * height <= 8 * 1024 * 1024
}

function createMarkingBatches(scene: Phaser.Scene, markingsDepth: number) {
  const batches: { drawable: { visible: boolean; setVisible(visible: boolean): unknown }; bounds: WorldBounds }[] = []
  const addBatch = <T>(
    items: readonly T[],
    endpoints: (item: T) => readonly [Vector2, Vector2],
    paint: (graphics: Phaser.GameObjects.Graphics) => void,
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
    batches.push({ drawable: graphics, bounds: {
      left: left - 8, top: top - 8, right: right + 8, bottom: bottom + 8,
    } })
  }
  return { batches, addBatch, scene, markingsDepth }
}

// A dash spans three path samples. Small groups keep offscreen strokes out
// of a phone viewport, while the cap bounds display objects on long stages.
const MIN_MARKINGS_PER_BATCH = 16
const MAX_MARKING_BATCHES = 64
const batchSize = (count: number) => Math.max(MIN_MARKINGS_PER_BATCH, Math.ceil(count / MAX_MARKING_BATCHES))

function addCurbBatches(markings: ReturnType<typeof createMarkingBatches>, geometry: TrackGeometry,
  night: boolean, environmentId: TrackEnvironmentId, bakeToyCurbs: boolean): void {
  const { batches, addBatch, scene, markingsDepth } = markings
  const staticCurbTextures: string[] = []
  let staticCurbTexturePixels = 0
  if (bakeToyCurbs) {
    scene.events.once('shutdown', () => {
      for (const texture of staticCurbTextures) scene.textures.remove(texture)
    })
  }
  const curbs = buildCurbSegments(geometry.path)
  const renderCurbBatch = (batch: typeof curbs) => {
    addBatch(batch, curb => [curb.start, curb.end], graphics => renderCurbSegments(graphics, batch, night, environmentId))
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
      batches.push({ drawable: image, bounds })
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
  snow = false,
): RaceTrackVisibility | undefined {
  const bitmap = createRaceBitmapAtlas(scene, geometry, night, environmentId, snow)
  const withBitmap = (update: UpdateRoadRibbonVisibility): RaceTrackVisibility =>
    bitmap ? Object.assign(update, { bitmap }) : update
  const markingsDepth = bitmap ? ROAD_MARKINGS_DEPTH : WORLD_RENDER_DEPTH.road
  // Complete atlas tiles include shoulders, road base and textured fill.
  // Only the untextured fallback needs the original ribbon graphics.
  const updateVisibility = bitmap ? undefined : renderRaceRoadRibbon(scene, geometry.path, geometry.ribbon, night, environmentId)
  if (!bitmap && !updateVisibility) {
    const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.road)
    renderRoadRibbon(graphics, geometry.path, geometry.ribbon, night, environmentId)
    renderTrackGeometryMarkings(graphics, geometry, night, environmentId)
    renderRoadTransitions(graphics, geometry.path, night)
    return undefined
  }

  // Keep the original paint order (all curbs, then stripes, then markers),
  // while allowing Phaser to skip off-screen marking commands each frame.
  const markings = createMarkingBatches(scene, markingsDepth)
  const { batches, addBatch } = markings
  addCurbBatches(markings, geometry, night, environmentId, bitmap !== undefined && environmentId === 'kids-room')
  const stripes = buildRoadStripes(geometry.path)
  const stripeBatchSize = batchSize(stripes.length)
  for (let i = 0; i < stripes.length; i += stripeBatchSize) {
    const batch = stripes.slice(i, i + stripeBatchSize)
    addBatch(batch, stripe => [stripe.previous, stripe.current], graphics => {
      for (const { previous, current } of batch) renderStripe(graphics, previous, current, night, environmentId)
    })
  }
  const graphics = scene.add.graphics().setDepth(markingsDepth)
  renderTrackMarkers(graphics, geometry, night)
  const transitionCues = buildRoadTransitionCues(geometry.path, night)
  const transitionBatchSize = batchSize(transitionCues.length)
  const cueBoundsPoints = ({ center, span }: typeof transitionCues[number]): readonly [Vector2, Vector2] => {
    // Gates can widen on bends. Include the longest arrow or slash offset
    // in any orientation, with the batch padding covering stroke widths.
    const radius = Math.hypot(Math.max(Math.abs(span.min), Math.abs(span.max)), 8)
    return [{ x: center.x - radius, y: center.y - radius }, { x: center.x + radius, y: center.y + radius }]
  }
  for (let index = 0; index < transitionCues.length; index += transitionBatchSize) {
    const batch = transitionCues.slice(index, index + transitionBatchSize)
    addBatch(batch, cueBoundsPoints, target => {
      for (const cue of batch) paintRoadTransitionCue(target, cue)
    })
  }
  return withBitmap((view, paddedViewport) => {
    updateVisibility?.(view, paddedViewport)
    bitmap?.render(view, paddedViewport)
    const viewport = paddedViewport ?? groundViewportBounds(view)
    for (const { drawable, bounds } of batches) {
      const visible = boundsVisible(bounds, viewport)
      if (drawable.visible !== visible) drawable.setVisible(visible)
    }
  })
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
  environmentId: TrackEnvironmentId = 'grass',
): void {
  const { path } = geometry
  renderCurbs(graphics, path, night, environmentId)
  for (const { previous, current } of buildRoadStripes(path)) {
    renderStripe(graphics, previous, current, night, environmentId)
  }
  renderTrackMarkers(graphics, geometry, night)
}

function buildRoadStripes(path: RoadPath) {
  const count = path.closed ? path.points.length : path.points.length - 1
  const blocked = junctionMarkingMask(path)
  const stripes = []
  for (let index = 0; index < count; index += 3) {
    const previous = path.points[index]
    const current = path.points[(index + 1) % path.points.length]
    if (previous && current && !blocked(previous, current, stripeWidth(previous))) {
      stripes.push({ previous, current })
    }
  }
  return stripes
}

function stripeWidth(point: RoadPath['points'][number]): number {
  return point.surface === 'street' ? 2.2 : 1.5
}

function renderStripe(graphics: Phaser.GameObjects.Graphics, previous: RoadPath['points'][number], current: RoadPath['points'][number], night: boolean, environmentId: TrackEnvironmentId): void {
  const spec = roadColorsForEnvironment(previous.surface, environmentId)
  graphics.lineStyle(stripeWidth(previous), color(night ? spec.nightStripe : spec.stripe), previous.surface === 'street' ? 0.78 : 0.45)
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
