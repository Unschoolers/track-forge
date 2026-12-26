import type { SurfaceId, Vector2 } from '@/domain/model'
import type { RoadRibbonQuad } from './roadRibbonQuads'

type BridgePolygonKind =
  | 'shadow-soft'
  | 'shadow-core'
  | 'side-face'
  | 'jump-lip'
  | 'edge'
  | 'surface'
type BridgeLineKind = 'pillar' | 'marking' | 'wall'

export interface BridgePrimitiveBase {
  readonly surface: SurfaceId
  readonly projectedDistance: number
  readonly deckHeight: number
  readonly terrainHeight: number
  readonly rampApproach?: boolean
}

export interface BridgePolygonPrimitive extends BridgePrimitiveBase {
  readonly kind: BridgePolygonKind
  readonly polygon: readonly [Vector2, Vector2, Vector2, Vector2]
  readonly deckHeights: readonly [number, number]
  readonly terrainHeights: readonly [number, number]
  readonly roadQuad?: RoadRibbonQuad
}

export interface BridgeLinePrimitive extends BridgePrimitiveBase {
  readonly kind: BridgeLineKind
  readonly start: Vector2
  readonly end: Vector2
  readonly distanceSpan?: readonly [number, number]
}

export type BridgePrimitive =
  | BridgePolygonPrimitive
  | BridgeLinePrimitive
