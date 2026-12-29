import { zoneKindsForEnvironment, type SceneryZones, type ZoneKind } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { isMeadowVerge } from './meadow/verge'

const cityKinds = zoneKindsForEnvironment('cityscape')
const roomKinds = zoneKindsForEnvironment('kids-room')

function roadsideLayer(matches: (kind: ZoneKind) => boolean) {
  const cache = new WeakMap<SceneryZones, SceneryZones>()
  return (zones: SceneryZones): SceneryZones | undefined => {
    let selected = cache.get(zones)
    if (!selected) {
      selected = zones.every(cell => matches(cell.kind)) ? zones : zones.filter(cell => matches(cell.kind))
      cache.set(zones, selected)
      cache.set(selected, selected)
    }
    return selected.length ? selected : undefined
  }
}

const sidewalks = roadsideLayer(kind => cityKinds.includes(kind))
const roomEdges = roadsideLayer(kind => roomKinds.includes(kind))
const promenades = roadsideLayer(kind => kind === 'desert-strip')
const verges = roadsideLayer(isMeadowVerge)

/** Avoid rebuilding roads for unrelated brushes. In particular, the shared
 * spectator ID must never put a city sidewalk in a pasture or rally camp. */
export function roadsideZones(environment: TrackEnvironmentId, zones?: SceneryZones): SceneryZones | undefined {
  if (!zones?.length) return
  if (environment === 'kids-room') return roomEdges(zones)
  if (environment === 'cityscape') return sidewalks(zones)
  if (environment === 'desert') return promenades(zones)
  if (environment === 'grass') return verges(zones)
}
