import type { SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'

const promenades = new WeakMap<SceneryZones, SceneryZones>()

/** Only a painted Strip has paving in Desert. Keep the same reference for
 * race preparation, the live atlas and editor frames. Rally shares a zone
 * ID with City spectators but does not get a concrete sidewalk. */
export function roadsideZones(environment: TrackEnvironmentId, zones?: SceneryZones): SceneryZones | undefined {
  if (!zones?.length) return
  if (environment === 'cityscape' || environment === 'kids-room') return zones
  if (environment !== 'desert') return
  let strip = promenades.get(zones)
  if (!strip) {
    strip = zones.filter(cell => cell.kind === 'desert-strip')
    promenades.set(zones, strip)
    promenades.set(strip, strip)
  }
  return strip.length ? strip : undefined
}
