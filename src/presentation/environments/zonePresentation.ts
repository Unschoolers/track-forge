import { hasDesertGround } from './desert/forecourt'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type { Track } from '@/domain/model'
import { supportsSceneryZones, type SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from './groundTexture'
import { createZonePlacement, type ZoneItem } from './zonePlacement'
import { createZoneStamp, drawCraneStamp, flyoverPaving, pavingScale, zoneSpriteRotation, ZONE_STAMP_SCALE } from './zoneStamps'

import { sameZoneWindow, zoneChunkWindow, zoneItemWindow, zoneStampBounds } from './zoneViewBounds'

const HALF = 0.5

type ZoneSource = Pick<Track, 'environmentId' | 'sceneryZones' | 'cityscapeAppearance' | 'desertAppearance' | 'kidsRoomAppearance' | 'trees' | 'scenery'>

/** Only the authored layer is persisted. Every view uses the same placement constraints. */
export function prepareSceneryZones(track: ZoneSource, geometry: TrackGeometry, zones: SceneryZones | undefined = activeSceneryZones(track)) {
  const environmentId = normalizeTrackEnvironmentId(track.environmentId)
  if (!zones?.length || !supportsSceneryZones(environmentId)) return
  return createZonePlacement(zones, geometry, track.trees, track.scenery ?? [], environmentId)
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

export function createFlyoverZones(track: Track, geometry: TrackGeometry, night: boolean) {
  const placement = prepareSceneryZones(track, geometry)
  if (!placement) return
  let previous: WorldBounds | undefined
  let prepared: { item: ZoneItem; bounds: WorldBounds }[] = []
  let blocks: typeof prepared = []
  return (ctx: CanvasRenderingContext2D, viewport: GroundViewport) => {
    const bounds = groundViewportBounds(viewport)
    const window = zoneChunkWindow(bounds)
    if (!sameZoneWindow(previous, window)) {
      prepared = placement.itemsIn(zoneItemWindow(window)).map(item => ({ item, bounds: zoneStampBounds(item) }))
      blocks = prepared.filter(({ item }) => item.feature.endsWith('-block') || hasDesertGround(item))
      previous = window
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
