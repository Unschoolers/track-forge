import { zoneKindsForEnvironment, type ZoneKind } from '@/domain/track/sceneryZones'
import { SCENERY_KINDS_BY_ENVIRONMENT, type SceneryPropKind, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { ZoneFeature } from '@/presentation/environments/zoneItem'
import { manualArtworkForZoneFeature } from '@/presentation/environments/zoneStamps'
import { zoneDefinition } from '@/presentation/environments/zones'

export interface ZonePropArtworkConflict {
  readonly environment: TrackEnvironmentId
  readonly zone: ZoneKind
  readonly feature: ZoneFeature
  readonly manualArtwork: SceneryPropKind | 'tree'
}

/** Check all declared placement rules, including alternatives in dynamic habitats,
 * plus picker thumbnails. This does not depend on a particular placement seed. */
export function zonePropArtworkConflicts(environment: TrackEnvironmentId): readonly ZonePropArtworkConflict[] {
  return zoneKindsForEnvironment(environment).flatMap(zone => {
    const { rules, thumbnail } = zoneDefinition(environment, zone)
    const features = new Set([thumbnail, ...rules.map(rule => rule.feature)])
    return [...features].flatMap(feature => {
      const manualArtwork = manualArtworkForZoneFeature(feature)
      return manualArtwork ? [{ environment, zone, feature, manualArtwork }] : []
    })
  })
}

export function zonePropConflictKey(conflict: ZonePropArtworkConflict): string {
  return [conflict.environment, conflict.zone, conflict.feature, conflict.manualArtwork].join('/')
}

export function allZonePropArtworkConflicts(): readonly ZonePropArtworkConflict[] {
  return (Object.keys(SCENERY_KINDS_BY_ENVIRONMENT) as TrackEnvironmentId[]).flatMap(zonePropArtworkConflicts)
}

/** Existing artwork debt, not an authoring permission. Remove each entry as
 * its zone gets independent art. No new entry may be added for a new zone or rule. */
export const EXISTING_ZONE_PROP_ARTWORK_DEBT: readonly string[] = [
  'cityscape/city-downtown/shrub/grass-shrub',
  'cityscape/city-downtown/tree/tree',
  'cityscape/city-industrial/shrub/grass-shrub',
  'cityscape/city-old-town/shrub/grass-shrub',
  'cityscape/city-old-town/tree/tree',
  'cityscape/city-park/flowers/grass-wildflowers',
  'cityscape/city-park/shrub/grass-shrub',
  'cityscape/city-park/tree/tree',
  'desert/desert-canyon/shrub/grass-shrub',
  'desert/desert-ghost/shrub/grass-shrub',
  'desert/desert-oasis/flowers/grass-wildflowers',
  'desert/desert-oasis/shrub/grass-shrub',
  'desert/desert-route/shrub/grass-shrub',
  'grass/dark-forest/flowers/grass-wildflowers',
  'grass/dark-forest/log/grass-log',
  'grass/dark-forest/shrub/grass-shrub',
  'grass/dark-forest/tree/tree',
  'grass/forest/flowers/grass-wildflowers',
  'grass/forest/log/grass-log',
  'grass/forest/shrub/grass-shrub',
  'grass/forest/tree/tree',
  'grass/rocky/boulder/grass-boulder',
  'kids-room/kids-bedtime/kids-book/kids-book',
  'kids-room/kids-bricks/kids-blocks/kids-blocks',
  'kids-room/kids-crafts/kids-book/kids-book',
  'kids-room/kids-crafts/kids-crayons/kids-crayons',
  'kids-room/kids-toys/kids-blocks/kids-blocks',
  'kids-room/kids-toys/kids-dinosaur/kids-dinosaur',
  'kids-room/kids-toys/kids-top/kids-top',
  'kids-room/spectators/kids-dinosaur/kids-dinosaur',
]

const existingDebt = new Set(EXISTING_ZONE_PROP_ARTWORK_DEBT)

export function auditZonePropArtwork(environment: TrackEnvironmentId) {
  const conflicts = zonePropArtworkConflicts(environment)
  return {
    conflicts,
    newConflicts: conflicts.filter(conflict => !existingDebt.has(zonePropConflictKey(conflict))),
  }
}
