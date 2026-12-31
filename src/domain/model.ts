export { CAR_IDS, isCarId, type CarId } from './carId.js'
import type { RoadDecoration } from './track/roadDecoration.js'
import type { NestedAppearanceLayers } from './track/environmentAppearance.js'
import type { TexturePaint } from './track/texturePaint.js'
import type { SceneryZones } from './track/sceneryZones.js'
import type { TreeSeason } from './track/treeSeason.js'
import type { SceneryTransform } from './track/sceneryTransform.js'
import type { SceneryProp, TrackEnvironmentId } from './track/trackEnvironment.js'
import type { TrackCreator } from './track/trackCreator.js'
import type { TrackTagId } from './track/trackDiscovery.js'

export const SURFACE_IDS = ['street', 'dirt', 'ice'] as const
export { DIFFICULTY_IDS, LIGHTING_MODES, isDifficultyId, isLightingMode, type DifficultyId, type LightingMode } from './race/ghostRaceConditions.js'
import type { LightingMode } from './race/ghostRaceConditions.js'
export const TERRAIN_KINDS = ['hill', 'water'] as const

export type SurfaceId = (typeof SURFACE_IDS)[number]
export type TerrainKind = (typeof TERRAIN_KINDS)[number]
export type TerrainBrushKind = TerrainKind | 'hill2' | 'ground'
export type RoadStructure = 'surface' | 'overpass' | 'jump'
export type CurveMode = 'smooth' | 'corner'
export type RouteKind = 'circuit' | 'point-to-point'

export function normalizeRouteKind(value: unknown): RouteKind {
  return value === 'point-to-point' ? 'point-to-point' : 'circuit'
}

export type TrackId = string & { readonly __trackId: unique symbol }

export type { Vector2 } from './geometry/vector2.js'
import type { Vector2 } from './geometry/vector2.js'

export interface TrackPoint extends Vector2 {
  readonly surface: SurfaceId
  /**
   * Stable authoring metadata is optional on in-memory legacy inputs. The
   * repository upgrades it before exposing persisted tracks.
   */
  readonly id?: string
  readonly curve?: CurveMode
  readonly tension?: number
  /** Structure of the authored road section leading to the next point. */
  readonly structure?: RoadStructure
  /** Cosmetic only, independent of the road material and racing line. */
  readonly decoration?: RoadDecoration
}

export interface Tree extends Vector2, SceneryTransform {
  /** Missing season preserves the original summer tree on legacy tracks. */
  readonly season?: TreeSeason
}

export interface TerrainCell {
  readonly column: number
  readonly row: number
  readonly kind: TerrainKind
  /** Hill plateau height in discrete levels; omitted means legacy level one. */
  readonly level?: 2
}

export interface TerrainMap {
  readonly cellSize: number
  readonly cells: readonly TerrainCell[]
}

export interface TrackStart {
  /** Normalized distance around the closed center path. */
  readonly ratio: number
  readonly reversed: boolean
}

/** A bounded replay attached to an explicitly shared creator time challenge. */
import type { CreatorGhostChallenge } from './track/creatorGhostChallenge.js'
export type { CreatorGhostChallenge } from './track/creatorGhostChallenge.js'

export interface Anchor {
  readonly sectionId: string
  readonly fraction: number
}

/** One extra arm, always connected to the original route at both ends. */
export interface RoadSplit {
  readonly id: string
  readonly entry: Anchor
  readonly exit: Anchor
  readonly interior: readonly TrackPoint[]
}

export interface DriftRules {
  readonly seconds: number
  readonly laps: number
}

export interface Track extends NestedAppearanceLayers {
  /** Omitted for standard races. The road and scenery always belong to this track. */
  readonly drift?: DriftRules
  readonly splits?: readonly RoadSplit[]
  readonly id: TrackId
  readonly name: string
  /** Optional discovery descriptors; they do not define course identity. */
  readonly tags?: readonly TrackTagId[]
  /** Optional five-character local discovery code. */
  readonly shortCode?: string
  /** Creator credit is independent of the editable track name and racing identity. */
  readonly creator?: TrackCreator
  /** Explicit provenance; old saved tracks may be unclassified until first startup migration. */
  readonly origin?: 'imported' | 'seeded' | 'local'
  /** Verified original file retained for forwarding an imported track. */
  readonly signedSource?: string
  /** Independently signed reply for the canonical source, never a nested wrapper. */
  readonly signedChallengeSource?: string
  /** Private inbox routing metadata; never part of a shared track file. */
  /** Read-only circuit saved independently of received inbox ghosts. */
  readonly inboxCourse?: true
  readonly inboxChallengeOrigin?: import('./progression/inboxChallengeOrigin.js').InboxChallengeOrigin
  readonly version: 8
  readonly points: readonly TrackPoint[]
  readonly routeKind?: RouteKind
  readonly trees: readonly Tree[]
  readonly terrain: TerrainMap
  /** World-aligned grass artwork, independent of terrain elevation and grip. */
  readonly texturePaint?: TexturePaint
  /** World-aligned Meadow scenery, independent of race geometry. */
  readonly sceneryZones?: SceneryZones
  readonly start?: TrackStart
  readonly recoveryCheckpoints?: readonly number[]
  /** New tracks add a checkpoint roughly every ten authored road points. */
  readonly autoCheckpoints?: boolean
  readonly lighting: LightingMode
  readonly environmentId?: TrackEnvironmentId
  readonly scenery?: readonly SceneryProp[]
  /** Present only when this track was imported from a creator ghost challenge. */
  readonly creatorChallenge?: CreatorGhostChallenge
  readonly raceRevision?: number
  readonly createdAt: number
  readonly updatedAt: number
}

export function asTrackId(value: string): TrackId {
  const normalized = value.trim()
  if (normalized.length === 0) {
    throw new Error('Track id cannot be empty')
  }
  return normalized as TrackId
}

export function isSurfaceId(value: unknown): value is SurfaceId {
  return typeof value === 'string' && SURFACE_IDS.some((id) => id === value)
}

