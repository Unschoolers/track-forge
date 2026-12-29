import { zoneKindsForEnvironment, type ZoneKind } from '@/domain/track/sceneryZones'
import { SCENERY_KINDS_BY_ENVIRONMENT, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import {
  SCENERY_ATLASES, SCENERY_SPRITE_SIZE, type ScenerySpriteKind,
} from '@/presentation/environments/sceneryBitmapArt'
import type { ZoneFeature } from '@/presentation/environments/zoneItem'
import { zoneStampBitmapCells } from '@/presentation/environments/zoneStamps'
import { zoneDefinition } from '@/presentation/environments/zones'

export interface ZonePropArtworkConflict {
  readonly environment: TrackEnvironmentId
  readonly zone: ZoneKind
  readonly feature: ZoneFeature
  readonly manualArtwork: ScenerySpriteKind
}

interface ArtworkCell {
  readonly atlas: { readonly url: string }
  readonly x: number
  readonly y: number
}

/** Compare the concrete sheet and cell across all environments, including the
 * shared tree atlas. The zone feature name can be completely different. */
export function manualArtworkAt(cell: ArtworkCell): ScenerySpriteKind | undefined {
  const atlas = SCENERY_ATLASES.find(candidate => candidate.url === cell.atlas.url)
  if (!atlas) return undefined
  const index = (cell.y / SCENERY_SPRITE_SIZE) * atlas.columns + cell.x / SCENERY_SPRITE_SIZE
  return atlas.kinds[index]
}

type ResolveArtwork = (feature: ZoneFeature) => readonly ArtworkCell[]

function manualFrames(feature: ZoneFeature, resolve: ResolveArtwork): readonly ScenerySpriteKind[] {
  return resolve(feature).flatMap(cell => {
    const frame = manualArtworkAt(cell)
    return frame ? [frame] : []
  })
}

/** Inspect all registered rules, including dynamic habitat alternatives and picker thumbnails. */
export function auditZonePropArtwork(environment: TrackEnvironmentId, resolve: ResolveArtwork = zoneStampBitmapCells) {
  const conflicts = zoneKindsForEnvironment(environment).flatMap(zone => {
    const { rules, thumbnail } = zoneDefinition(environment, zone)
    const features = new Set([thumbnail, ...rules.map(rule => rule.feature)])
    return [...features].flatMap(feature => manualFrames(feature, resolve).map(manualArtwork => ({ environment, zone, feature, manualArtwork })))
  }) satisfies ZonePropArtworkConflict[]
  return { conflicts }
}

export function allZonePropArtworkConflicts(): readonly ZonePropArtworkConflict[] {
  return (Object.keys(SCENERY_KINDS_BY_ENVIRONMENT) as TrackEnvironmentId[])
    .flatMap(environment => auditZonePropArtwork(environment).conflicts)
}
