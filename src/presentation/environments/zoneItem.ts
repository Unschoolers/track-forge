import type { Vector2 } from '@/domain/geometry/vector2'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import type { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import type { DistrictFeature } from './districtCatalog'
import type { HabitatFeature } from './meadowHabitat'
import type { BedroomZoneFeature } from './sceneryBitmapArt'

export interface StreetSection extends Vector2 {
  readonly nx: number
  readonly ny: number
}

interface StreetJoins {
  readonly grid?: Vector2 & { readonly span: number }
  readonly left?: StreetSection
  readonly right?: StreetSection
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
  readonly bend?: number
  readonly frontage?: StreetJoins
}

export type KidsZoneFeature = (typeof SCENERY_KINDS_BY_ENVIRONMENT)['kids-room'][number] | BedroomZoneFeature

export type ZoneFeature = KidsZoneFeature | HabitatFeature | DistrictFeature | 'tree' | 'shrub' | 'flowers' | 'log' | 'boulder' | 'stones' | 'reeds' | 'lilies' | 'crowd'
  | 'city-bench' | 'city-festival' | 'city-marina'
