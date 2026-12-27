import type { RoadStructure, SurfaceId, Vector2 } from '@/domain/model'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import type { RoadSurfaceProfile } from '@/domain/track/roadSurface'

export interface TrackCrossing {
  readonly key: string
  readonly position: Vector2
  readonly firstSegment: number
  readonly secondSegment: number
  readonly firstPathIndex: number
  readonly secondPathIndex: number
  readonly firstTangent: Vector2
  readonly secondTangent: Vector2
  readonly firstSurface: SurfaceId
  readonly secondSurface: SurfaceId
  readonly polygon: readonly [Vector2, Vector2, Vector2, Vector2]
  readonly bridgeHalfLength: number
  readonly upperSegment: number | null
  readonly firstHeight: number
  readonly secondHeight: number
  readonly upperPathIndex: number | null
}

export interface RoadPathPoint extends Vector2 {
  readonly surface: SurfaceId
  readonly distance: number
  readonly segment: number
  readonly sectionId: string
  readonly structure: RoadStructure
}

export interface CompiledSplit {
  readonly id: string
  readonly entryIndex: number
  readonly exitIndex: number
  readonly path: RoadPath
}

export interface RoadPath {
  readonly splits?: readonly CompiledSplit[]
  readonly points: readonly RoadPathPoint[]
  readonly totalLength: number
  readonly closed: boolean
  readonly terrainSurface: TerrainSurface
  readonly roadSurface: RoadSurfaceProfile
  readonly crossings: readonly TrackCrossing[]
}

export interface NearestPathPoint {
  readonly index: number
  readonly point: RoadPathPoint
  readonly distance: number
}
