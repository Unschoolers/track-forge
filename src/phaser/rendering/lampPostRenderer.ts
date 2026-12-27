import type Phaser from 'phaser'
import { LampSpacingIndex } from '@/phaser/rendering/lampSpacingIndex'
export { LampSpacingIndex }
import type { Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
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
const DAY_POST = { base: 0x242d30, opacity: 1, radius: 2.2, width: 3.4, steel: 0x4a5558 }

export function renderLampPosts(
  graphics: Phaser.GameObjects.Graphics,
  posts: readonly LampPost[],
  night: boolean,
  fixtureTint?: number,
): void {
  const style = night ? LIT_POST : DAY_POST
  for (const post of posts) {
    const top = lampFixturePosition(post.position)
    if (!night) {
      graphics.lineStyle(3.2, 0x17201c, 0.24)
      graphics.lineBetween(
        post.position.x,
        post.position.y,
        post.shadowEnd.x,
        post.shadowEnd.y,
      )
    }
    // The grade-level footing is subtler under a lit post. Paint it before
    // the stem and bulb so it reads as support rather than a second fixture.
    graphics.fillStyle(style.base, style.opacity)
    graphics.fillCircle(post.position.x, post.position.y, style.radius)
    graphics.lineStyle(style.width, style.steel, 1)
    graphics.lineBetween(
      post.position.x,
      post.position.y,
      top.x,
      top.y,
    )
    graphics.fillStyle(night ? fixtureTint ?? 0xffe4a3 : 0xd8dde0, 1)
    graphics.fillCircle(top.x, top.y, night && fixtureTint === undefined ? 3.2 : 2.6)
  }
}
