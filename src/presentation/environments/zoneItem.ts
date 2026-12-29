import type { RoomLandmark } from './kidsRoom/landmarks'
import type { DesertFeature } from './desert/catalog'
import type { Vector2 } from '@/domain/geometry/vector2'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import type { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import type { DistrictFeature } from './districtCatalog'
import type { HabitatFeature } from './meadowHabitat'
import type { BedroomZoneFeature } from './sceneryBitmapArt'

export const CURB_ACCESS = { unit: 100, maxDepth: 73, overlap: 2 }

export interface StreetSection extends Vector2 {
  readonly nx: number
  readonly ny: number
}

interface StreetJoins {
  readonly grid?: Vector2 & { readonly span: number; readonly period: number }
  readonly left?: StreetSection
  readonly right?: StreetSection
  readonly leftNeighbor?: DistrictFeature
  readonly rightNeighbor?: DistrictFeature
}

export interface ZoneItem extends Vector2 {
  readonly kind: ZoneKind
  readonly feature: ZoneFeature
  readonly size: number
  readonly angle: number
  readonly variant: number
  readonly finish?: number
  readonly phase: number
  readonly crane?: true
  readonly rally?: true
  /** Projected shadow length in normalized stamp coordinates. */
  readonly cast?: number
  readonly bend?: number
  /** Depth of the curb-side walk in the block's normalized stamp coordinates. */
  readonly curbAccess?: number
  readonly frontage?: StreetJoins
  /** Shared habitat edges relative to this center, in normalized world axes. */
  readonly desertLinks?: readonly Vector2[]
}

export type KidsZoneFeature = (typeof SCENERY_KINDS_BY_ENVIRONMENT)['kids-room'][number] | BedroomZoneFeature

export type MeadowFieldFeature = 'cow' | 'hay-bale' | 'fruit-tree' | 'cottage' | 'market' | 'farmstead' | 'hedgerow'

export type ZoneFeature = RoomLandmark | MeadowFieldFeature | KidsZoneFeature | DesertFeature | HabitatFeature | DistrictFeature | 'tree' | 'shrub' | 'flowers' | 'log' | 'boulder' | 'stones' | 'reeds' | 'lilies' | 'crowd'
  | 'city-bench' | 'city-festival' | 'city-marina'
