import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type { Track } from '@/domain/model'
import { supportsSceneryZones, type SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { planZones } from './zonePlacement'
import { createZoneStamp, zoneSpriteRotation, ZONE_STAMP_SCALE } from './zoneStamps'

const HALF = 0.5

type ZoneSource = Pick<Track, 'environmentId' | 'sceneryZones' | 'cityscapeAppearance' | 'trees' | 'scenery'>

/** Only the authored layer is persisted. Every view uses the same placement constraints. */
export function prepareSceneryZones(track: ZoneSource, geometry: TrackGeometry, zones: SceneryZones | undefined = activeSceneryZones(track)) {
  if (!zones?.length || !supportsSceneryZones(normalizeTrackEnvironmentId(track.environmentId))) return
  return planZones(zones, geometry, track.trees, track.scenery ?? [], normalizeTrackEnvironmentId(track.environmentId))
}

export function createFlyoverZones(track: Track, geometry: TrackGeometry, night: boolean) {
  const items = prepareSceneryZones(track, geometry)
  if (!items?.length) return
  const prepared = items.map(item => ({
    item, width: ZONE_STAMP_SCALE * item.size, rotation: zoneSpriteRotation(item),
  }))
  return (ctx: CanvasRenderingContext2D, visible: (x: number, y: number) => boolean) => {
    for (const { item, width, rotation } of prepared) {
      if (!visible(item.x, item.y)) continue
      // Resolve cutouts through the shared cache without retaining evicted canvases.
      const stamp = createZoneStamp(item, night, 0)
      ctx.save()
      ctx.translate(item.x, item.y)
      ctx.rotate(rotation)
      ctx.drawImage(stamp, -width * HALF, -width * HALF, width, width)
      ctx.restore()
    }
  }
}
