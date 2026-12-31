import { hasDesertGround } from './desert/forecourt'
import { roomScenes, type SceneTiles } from './kidsRoom/roomScenes'
import { createArtCanvas } from './meadowBitmapArt'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type { Track } from '@/domain/model'
import { supportsSceneryZones, type SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from './groundTexture'
import { createZonePlacement, type ZoneItem, type ZonePlacement } from './zonePlacement'
import { createZoneStamp, drawCraneStamp, flyoverPaving, pavingScale, zoneSpriteRotation, ZONE_STAMP_SCALE } from './zoneStamps'

import { sameZoneWindow, ZONE_CHUNK_SIZE, zoneChunkWindow, zoneItemWindow, zoneStampBounds } from './zoneViewBounds'

const HALF = 0.5

export interface PreparedSceneryZones extends ZonePlacement {
  readonly scenes?: SceneTiles
}

type ZoneSource = Pick<Track, 'environmentId' | 'sceneryZones' | 'cityscapeAppearance' | 'desertAppearance' | 'kidsRoomAppearance' | 'trees' | 'scenery'>

/** Only the authored layer is persisted. Every view uses the same placement constraints. */
export function prepareSceneryZones(
  track: ZoneSource, geometry: TrackGeometry, zones: SceneryZones | undefined = activeSceneryZones(track), roadClearance?: number,
): PreparedSceneryZones | undefined {
  const environmentId = normalizeTrackEnvironmentId(track.environmentId)
  if (!zones?.length || !supportsSceneryZones(environmentId)) return
  const environment = roadClearance === undefined ? environmentId : { environmentId, roadClearance }
  const placement = createZonePlacement(zones, geometry, track.trees, track.scenery ?? [], environment)
  return environmentId === 'kids-room' ? { ...placement, scenes: roomScenes(zones, geometry, track) } : placement
}

function drawFlyoverZone(ctx: CanvasRenderingContext2D, item: ZoneItem, stamp: HTMLCanvasElement, scale = ZONE_STAMP_SCALE): void {
  const width = scale * item.size
  ctx.save()
  ctx.translate(item.x, item.y)
  ctx.rotate(zoneSpriteRotation(item))
  ctx.drawImage(stamp, -width * HALF, -width * HALF, width, width)
  ctx.restore()
}

function intersects(first: WorldBounds, second: WorldBounds): boolean {
  return first.left <= second.right && first.right >= second.left && first.top <= second.bottom && first.bottom >= second.top
}

const SCENE_PIXELS = 3_145_728

function flyoverScenes(scenes: SceneTiles, night: boolean) {
  let cached = new Map<string, { bounds: WorldBounds; canvas: HTMLCanvasElement }>()
  return (window: WorldBounds) => {
    const tiles = scenes(window)
    const size = Math.max(1, Math.min(ZONE_CHUNK_SIZE, Math.floor(Math.sqrt(SCENE_PIXELS / tiles.size))))
    const next: typeof cached = new Map()
    for (const [key, tile] of tiles) {
      const entry = cached.get(key)
      if (entry?.canvas.width === size) next.set(key, entry)
      else {
        const { canvas, context } = createArtCanvas(size)
        const { bounds } = tile
        context.scale(size / ZONE_CHUNK_SIZE, size / ZONE_CHUNK_SIZE)
        context.translate(-bounds.left, -bounds.top)
        tile.paint(context, night)
        next.set(key, { canvas, bounds })
      }
    }
    cached = next
    return [...next.values()]
  }
}

export function createFlyoverZones(track: Track, geometry: TrackGeometry, night: boolean) {
  const placement = prepareSceneryZones(track, geometry)
  if (!placement) return
  const prepareScenes = placement.scenes && flyoverScenes(placement.scenes, night)
  let backgrounds: { bounds: WorldBounds; canvas: HTMLCanvasElement }[] = []
  let previous: WorldBounds | undefined
  let prepared: { item: ZoneItem; bounds: WorldBounds }[] = []
  let blocks: typeof prepared = []
  return (ctx: CanvasRenderingContext2D, viewport: GroundViewport) => {
    const bounds = groundViewportBounds(viewport)
    const window = zoneChunkWindow(bounds)
    if (!sameZoneWindow(previous, window)) {
      if (prepareScenes) backgrounds = prepareScenes(window)
      prepared = placement.itemsIn(zoneItemWindow(window)).map(item => ({ item, bounds: zoneStampBounds(item) }))
      blocks = prepared.filter(({ item }) => item.feature.endsWith('-block') || hasDesertGround(item))
      previous = window
    }
    for (const { canvas, bounds: region } of backgrounds) {
      if (intersects(region, bounds)) ctx.drawImage(canvas, region.left, region.top, ZONE_CHUNK_SIZE, ZONE_CHUNK_SIZE)
    }
    for (const { item, bounds: stampBounds } of blocks) {
      if (intersects(stampBounds, bounds)) drawFlyoverZone(ctx, item, flyoverPaving(item, night), pavingScale(item))
    }
    for (const { item, bounds: stampBounds } of prepared) {
      if (!intersects(stampBounds, bounds)) continue
      drawFlyoverZone(ctx, item, createZoneStamp(item, night, 0))
      if (item.crane) drawCraneStamp(ctx, item, night)
    }
  }
}
