import type { Track } from '@/domain/model'
import { zoneKindsForEnvironment } from '@/domain/track/sceneryZones'
import { ERASE_TEXTURE, textureMaterialsForEnvironment } from '@/domain/track/texturePaint'
import { normalizeTrackEnvironmentId, SCENERY_KINDS_BY_ENVIRONMENT, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'

// A review copy must retain unknown and inactive export fields verbatim. Keep
// its write path explicit, and test it against the game's active-layer readers.
type Layer = 'root' | Extract<keyof Track, `${string}Appearance`> | null
const LAYERS = {
  grass: 'root',
  cityscape: 'cityscapeAppearance',
  desert: 'desertAppearance',
  'kids-room': 'kidsRoomAppearance',
} as const satisfies Record<TrackEnvironmentId, Layer>

export const reviewEnvironmentIds = Object.keys(LAYERS)

export function environmentContract(id: string) {
  const environment = normalizeTrackEnvironmentId(id)
  if (environment !== id) throw new Error(`Unknown environment: ${id}`)
  const layer = LAYERS[environment]
  const materials = textureMaterialsForEnvironment(environment)
  const zones = zoneKindsForEnvironment(environment)
  const props = SCENERY_KINDS_BY_ENVIRONMENT[environment]
  if (Boolean(layer) !== Boolean(materials.length || zones.length)) {
    throw new Error(`${id}: review layer and editor catalogs disagree`)
  }
  const ids = new Set(materials.map(material => material.id))
  if (ids.size !== materials.length || materials.some(({ id, label }) => !Number.isInteger(id) || id < 0 || id >= ERASE_TEXTURE || !label.trim())) {
    throw new Error(`${id}: invalid or duplicate paint material`)
  }
  if (new Set(zones).size !== zones.length || new Set(props).size !== props.length) {
    throw new Error(`${id}: duplicate zone or prop kind`)
  }
  return { environment, layer, materials, zones, props }
}
