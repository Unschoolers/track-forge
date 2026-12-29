import type { Vector2 } from '@/domain/geometry/vector2'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import type { HabitatFeature } from './meadowHabitat'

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
  readonly phase: number
  readonly crane?: true
  readonly bend?: number
  readonly frontage?: StreetJoins
}

export type ZoneFeature = HabitatFeature | 'tree' | 'shrub' | 'flowers' | 'log' | 'boulder' | 'stones' | 'reeds' | 'lilies' | 'crowd'
  | 'old-town-block' | 'downtown-block' | 'freight-block' | 'city-bench' | 'city-festival' | 'city-marina'
