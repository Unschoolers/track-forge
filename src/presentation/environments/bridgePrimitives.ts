import type { SurfaceId, Vector2 } from '@/domain/model'
import type { RoadRibbonQuad } from './roadRibbonQuads'

type BridgePolygonKind =
  | 'shadow-soft'
  | 'shadow-core'
  | 'side-face'
  | 'jump-lip'
  | 'edge'
  | 'surface'
type BridgeLineKind = 'pillar' | 'abutment' | 'marking' | 'wall'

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
  readonly jump?: boolean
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

/** Maximum reach of the painted grounding band across the pier foot. */
export const BRIDGE_PIER_FOOT_RADIUS = 14

export type BridgePaintCommand =
  | { readonly kind: 'fill'; readonly polygon: BridgePolygonPrimitive['polygon']; readonly color: number; readonly alpha: number }
  | { readonly kind: 'line'; readonly start: Vector2; readonly end: Vector2; readonly width: number; readonly color: number; readonly alpha: number }

export function bridgeLerp(a: Vector2, b: Vector2, fraction: number): Vector2 {
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction }
}
