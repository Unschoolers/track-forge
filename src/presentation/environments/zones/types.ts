import type { ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import type { RoadDecoration } from '@/domain/track/roadDecoration'
import type { ZoneCell, ZoneKind } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import type { TERRAIN_MATERIAL_REFERENCES } from '../terrainMaterialReferences'
import type { ZoneFeature } from '../zoneItem'
import type { FrontageLayout } from '../streetFrontages'

export interface ZoneRule {
  readonly feature: ZoneFeature
  readonly chance: number
  readonly edgeChance?: number
  readonly minSize: number
  readonly maxSize: number
  readonly spacing?: number
  readonly gridPeriod?: number
  readonly frontage?: FrontageLayout
  readonly variants?: readonly [number, ...number[]]
}

export interface ZoneDefinition<Environment extends TrackEnvironmentId = TrackEnvironmentId> {
  readonly short: string
  readonly full: string
  readonly guidance: string
  readonly thumbnail: ZoneFeature
  readonly thumbnailVariant?: number
  readonly trackDecorations: readonly RoadDecoration[]
  readonly terrain: (typeof TERRAIN_MATERIAL_REFERENCES)[Environment]
  /** All possible rules for sizing the placement window. Rule order also seeds static placements. */
  readonly rules: readonly ZoneRule[]
  /** Position-based multiplier for natural clumps inside a brush stroke. */
  readonly densityWeight?: (cell: ZoneCell) => number
  /** A dynamic habitat selects an ordered subset without allocating per cell. */
  readonly select?: (cell: ZoneCell, edge: boolean, index: ZoneCellIndex) => readonly ZoneRule[]
}

export type ZoneDefinitions = Readonly<Partial<Record<ZoneKind, ZoneDefinition>>>

export const CROWD_RULE = { feature: 'crowd', chance: 0.87, minSize: 60, maxSize: 80 } as const satisfies ZoneRule
