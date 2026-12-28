import type Phaser from 'phaser'
import { batchVisibility } from './raceTerrainChunks'
import { filterStaticWorldTexture } from './staticWorldFiltering'
import { LampSpacingIndex } from '@/phaser/rendering/lampSpacingIndex'
export { LampSpacingIndex }
import type { Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import {
  projectSunShadowOntoLocalGround,
  projectSunShadowOntoTerrain,
  type TrackShadowMode,
  WORLD_LIGHTING,
} from '@/phaser/rendering/lighting'

export interface LampPost {
  readonly position: Vector2
  readonly roadAnchor: Vector2
  readonly side: -1 | 1
  readonly height: number
  readonly baseHeight: number
  readonly terrainHeight: number
  readonly shadowEnd: Vector2
  readonly bridge: boolean
  readonly pathDistance: number
  readonly spacing: 90 | 150
}

export interface LampLight {
  readonly center: Vector2
  readonly fixture: Vector2
  readonly angle: number
  readonly radius: number
  readonly intensity: number
  readonly bridge: boolean
}

// Single source for both the vector lights and the pre-baked race glow atlas.
export const LAMP_LIGHT_PROFILE = {
  road: { radius: 46, intensity: 0.12 },
  bridge: { radius: 54, intensity: 0.14 },
} as const

const lampCaches: Record<TrackShadowMode, WeakMap<TrackGeometry, readonly LampPost[]>> = {
  terrain: new WeakMap(),
  'local-ground': new WeakMap(),
}
// Lamp geometry does not change during a race; avoid remapping it at 60 FPS.
const lightCache = new WeakMap<readonly LampPost[], readonly LampLight[]>()
const FIXTURE_OFFSET = 5

function lampFixturePosition(position: Vector2): Vector2 {
  return {
    x: position.x - WORLD_LIGHTING.sunShadowDirection.x * FIXTURE_OFFSET,
    y: position.y - WORLD_LIGHTING.sunShadowDirection.y * FIXTURE_OFFSET,
  }
}

function pointDistance(left: Vector2, right: Vector2): number {
  return Math.hypot(right.x - left.x, right.y - left.y)
}

function circularDistance(
  left: number,
  right: number,
  total: number,
): number {
  const direct = Math.abs(left - right)
  return Math.min(direct, Math.max(0, total - direct))
}

function lampSpacing(bridge: boolean): LampPost['spacing'] { return bridge ? 90 : 150 }

function buildLamp(geometry: TrackGeometry, index: number, position: Vector2, shadowMode: TrackShadowMode,
  { sample, side, bridge, spacing }: { sample: TrackGeometry['ribbon'][number]; side: -1 | 1; bridge: boolean; spacing: LampPost['spacing'] }): LampPost {
  const { path } = geometry
  const height = 18
  const localRoad = path.roadSurface.at(index, position)
  const shadow = shadowMode === 'local-ground'
    ? projectSunShadowOntoLocalGround(position, localRoad.height + height, localRoad.terrainHeight)
    : projectSunShadowOntoTerrain(position, localRoad.height + height, path.terrainSurface)
  return {
    position,
    roadAnchor: {
      x: sample.center.x + sample.normal.x * 8 * side,
      y: sample.center.y + sample.normal.y * 8 * side,
    },
    side,
    height,
    baseHeight: localRoad.height,
    terrainHeight: shadow.terrainHeight,
    shadowEnd: shadow.point,
    bridge,
    pathDistance: sample.center.distance,
    spacing,
  }
}

function shouldSkipLamp(
  geometry: TrackGeometry,
  sample: TrackGeometry['ribbon'][number],
): boolean {
  return circularDistance(sample.center.distance, geometry.start.distance, geometry.path.totalLength) < 72 ||
    geometry.crossings.some(crossing => crossing.upperSegment === null &&
      pointDistance(sample.center, crossing.position) < 64)
}

export function buildLampPosts(
  geometry: TrackGeometry,
  shadowMode: TrackShadowMode = 'terrain',
): readonly LampPost[] {
  const cached = lampCaches[shadowMode].get(geometry)
  if (cached) return cached
  const work = prepareLampPosts(geometry, shadowMode)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

export function* prepareLampPosts(
  geometry: TrackGeometry,
  shadowMode: TrackShadowMode = 'terrain',
): Generator<void, readonly LampPost[], void> {
  const cache = lampCaches[shadowMode]
  const cached = cache.get(geometry)
  if (cached) return cached
  const { path, ribbon } = geometry
  if (path.totalLength <= 0 || ribbon.length === 0) return []

  const posts: LampPost[] = []
  const spacingIndex = new LampSpacingIndex()
  const offset = ROAD_GEOMETRY.edgeWidth / 2 + 11
  let nextDistance = 0
  let nextSide: -1 | 1 = -1
  for (const [index, sample] of ribbon.entries()) {
    if (index % 64 === 0) yield
    if (sample.center.distance + 0.001 < nextDistance) continue
    yield
    const roadSurface = path.roadSurface.at(index)
    const bridge =
      roadSurface.structureHeight >=
      ROAD_GEOMETRY.bridgeWallClearance * WORLD_ELEVATION.levelHeight
    const spacing = lampSpacing(bridge)
    nextDistance = sample.center.distance + spacing

    if (shouldSkipLamp(geometry, sample)) continue

    const side: -1 | 1 = nextSide
    nextSide = side === -1 ? 1 : -1
    const position = {
      x: sample.center.x + sample.normal.x * offset * side,
      y: sample.center.y + sample.normal.y * offset * side,
    }
    if (!spacingIndex.tryAdd(position)) continue
    posts.push(buildLamp(geometry, index, position, shadowMode, { sample, side, bridge, spacing }))
  }
  const completed = cache.get(geometry)
  if (completed) return completed
  cache.set(geometry, posts)
  return posts
}

export function buildLampLights(
  posts: readonly LampPost[],
): readonly LampLight[] {
  const cached = lightCache.get(posts)
  if (cached) return cached
  const lights = posts.map((post) => ({
    center: post.roadAnchor,
    fixture: lampFixturePosition(post.position),
    angle: Math.atan2(post.roadAnchor.y - post.position.y, post.roadAnchor.x - post.position.x),
    ...(post.bridge ? LAMP_LIGHT_PROFILE.bridge : LAMP_LIGHT_PROFILE.road),
    bridge: post.bridge,
  }))
  lightCache.set(posts, lights)
  return lights
}

const LIT_POST = { base: 0x68757a, opacity: .62, radius: 1.45, width: 2.2, steel: 0x7b8790 }
const DAY_POST = { base: 0x202c32, opacity: 1, radius: 2.75, width: 2.6, steel: 0x34424c }
const POST_HIGHLIGHT = { width: .95, offset: .48, color: 0xb3c0c6, alpha: .9 }
const FLOODLIGHT = {
  crossbar: { width: 4.6, halfSpan: 3.8, color: 0x1a252d },
  panel: { innerOffset: .4, outerInset: .48, widthInset: 1.2, color: 0x52616d },
  rim: { width: 1.35, rise: 1, color: 0xa2b2b7 },
  lens: { defaultTint: 0xffe4a3, defaultRadius: 3.2, tintedRadius: 2.6 },
}

const POST_SHADOW = { color: 0x17201c, alpha: .24, width: 3.2 } as const
const BODY_TEXTURE = 'trackforge-race-lamp-body'
const BODY_SIZE = 16
// A tiny body can use substantially more texels per world unit than the road
// atlas. This preserves the original outlines even when the countdown zooms.
const BODY_DENSITY = 16

// Crossbar, split housings and a sunlit upper lip share one cached sprite.
// The centre stays registered with the night halo and wet-road reflection.
function paintFloodlight(graphics: Phaser.GameObjects.Graphics, top: Vector2): void {
  const { x, y } = top
  const { crossbar, panel, rim } = FLOODLIGHT
  graphics.lineStyle(crossbar.width, crossbar.color)
  graphics.lineBetween(x - crossbar.halfSpan, y, x + crossbar.halfSpan, y)
  for (const side of [-1, 1]) {
    const start = x + side * panel.innerOffset
    const end = x + side * (crossbar.halfSpan - panel.outerInset)
    graphics.lineStyle(crossbar.width - panel.widthInset, panel.color)
    graphics.lineBetween(start, y, end, y)
    graphics.lineStyle(rim.width, rim.color)
    graphics.lineBetween(start, y - rim.rise, end, y - rim.rise)
  }
}

function renderLampBody(graphics: Phaser.GameObjects.Graphics, position: Vector2, night: boolean, fixtureTint?: number): void {
  const style = night ? LIT_POST : DAY_POST
  const top = lampFixturePosition(position)
  // Keep the grade-level footing underneath the stem and bulb.
  graphics.fillStyle(style.base, style.opacity)
  graphics.fillCircle(position.x, position.y, style.radius)
  graphics.lineStyle(style.width, style.steel, 1)
  graphics.lineBetween(position.x, position.y, top.x, top.y)
  const { width, offset, color, alpha } = POST_HIGHLIGHT
  graphics.lineStyle(width, color, alpha)
  graphics.lineBetween(position.x + offset, position.y - offset, top.x + offset, top.y - offset)
  paintFloodlight(graphics, top)
  if (night) {
    const { defaultTint, defaultRadius, tintedRadius } = FLOODLIGHT.lens
    graphics.fillStyle(fixtureTint ?? defaultTint, 1)
    graphics.fillCircle(top.x, top.y, fixtureTint === undefined ? defaultRadius : tintedRadius)
  }
}

export function renderLampPosts(
  graphics: Phaser.GameObjects.Graphics,
  posts: readonly LampPost[],
  night: boolean,
  fixtureTint?: number,
): void {
  for (const post of posts) {
    if (!night) {
      graphics.lineStyle(POST_SHADOW.width, POST_SHADOW.color, POST_SHADOW.alpha)
      graphics.lineBetween(post.position.x, post.position.y, post.shadowEnd.x, post.shadowEnd.y)
    }
    renderLampBody(graphics, post.position, night, fixtureTint)
  }
}

/** Bake the identical shared vector body once per race/lighting selection. */
export function prepareRaceLampBody(scene: Phaser.Scene, night: boolean, fixtureTint: number): string {
  const key = `${BODY_TEXTURE}-${night ? fixtureTint : 'day'}`
  const size = BODY_SIZE * BODY_DENSITY
  const graphics = scene.add.graphics()
  try {
    graphics.scaleCanvas(BODY_DENSITY, BODY_DENSITY)
    renderLampBody(graphics, { x: BODY_SIZE / 2, y: BODY_SIZE / 2 }, night, fixtureTint)
    graphics.generateTexture(key, size, size)
  } finally {
    graphics.destroy()
  }
  if (!scene.textures.exists(key)) throw new Error('Could not create race lamp body texture')
  filterStaticWorldTexture(scene.textures.get(key))
  scene.events.once('shutdown', () => scene.textures.remove(key))
  return key
}

/** Same butt-ended line as Phaser's single-segment stroke, using a white quad. */
function createRaceLampShadow(scene: Phaser.Scene, { position, shadowEnd }: LampPost): Phaser.GameObjects.Image | undefined {
  const dx = shadowEnd.x - position.x, dy = shadowEnd.y - position.y
  const length = Math.hypot(dx, dy)
  if (!length) return undefined
  return scene.add.image(position.x + dx / 2, position.y + dy / 2, '__WHITE')
    .setDepth(WORLD_RENDER_DEPTH.lamp).setDisplaySize(length, POST_SHADOW.width)
    .setRotation(Math.atan2(dy, dx)).setTint(POST_SHADOW.color).setAlpha(POST_SHADOW.alpha)
}

/** Create only static images; retain shadow/body order and the existing batch
 * visibility bounds. Ordinary Images batch alongside other world sprites. */
export function createRaceLampPostBatch(scene: Phaser.Scene, posts: readonly LampPost[], night: boolean, key: string) {
  const images: Phaser.GameObjects.Image[] = []
  for (const post of posts) {
    const shadow = night ? undefined : createRaceLampShadow(scene, post)
    if (shadow) images.push(shadow)
    images.push(scene.add.image(post.position.x, post.position.y, key)
      .setDepth(WORLD_RENDER_DEPTH.lamp).setDisplaySize(BODY_SIZE, BODY_SIZE))
  }
  return batchVisibility(images)
}
