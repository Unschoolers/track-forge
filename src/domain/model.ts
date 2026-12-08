export { CAR_IDS, isCarId, type CarId } from './carId.js'
import type { TreeSeason } from '@/domain/track/treeSeason'
import type { SceneryTransform } from '@/domain/track/sceneryTransform'
import type { SceneryProp, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TrackCreator } from '@/domain/track/trackCreator'
import type { TrackTagId } from '@/domain/track/trackDiscovery'

export const SURFACE_IDS = ['street', 'dirt', 'ice'] as const
export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const
export const LIGHTING_MODES = ['day', 'night'] as const
export const TERRAIN_KINDS = ['hill', 'water'] as const

export type SurfaceId = (typeof SURFACE_IDS)[number]
export type DifficultyId = (typeof DIFFICULTY_IDS)[number]
export type LightingMode = (typeof LIGHTING_MODES)[number]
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

export interface Track {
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
  readonly inboxChallengeOrigin?: import('./progression/inboxChallengeOrigin.js').InboxChallengeOrigin
  readonly version: 8
  readonly points: readonly TrackPoint[]
  readonly routeKind?: RouteKind
  readonly trees: readonly Tree[]
  readonly terrain: TerrainMap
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

export function isDifficultyId(value: unknown): value is DifficultyId {
  return (
    typeof value === 'string' &&
    DIFFICULTY_IDS.some((id) => id === value)
  )
}

export function isLightingMode(value: unknown): value is LightingMode {
  return (
    typeof value === 'string' &&
    LIGHTING_MODES.some((mode) => mode === value)
  )
}
