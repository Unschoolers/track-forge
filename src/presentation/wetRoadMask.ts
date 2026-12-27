import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { Vector2 } from '@/domain/model'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'

export function groundedRoadQuads(geometry: TrackGeometry): readonly RoadRibbonQuad[] {
  return buildRoadRibbonQuads(geometry.path, geometry.ribbon).filter(quad =>
    quad.from.structure === 'surface' && quad.to.structure === 'surface')
}

export function wetRoadQuads(geometry: TrackGeometry): readonly RoadRibbonQuad[] {
  return groundedRoadQuads(geometry).filter(quad => quad.surface === 'street')
}

export interface MaskPlan {
  readonly origin: Vector2
  readonly extent: Vector2
  readonly width: number
  readonly height: number
}

export function planWetRoadMask(quads: readonly RoadRibbonQuad[], maxSize: number, bounds: 'road' | 'edge' = 'road'): MaskPlan | undefined {
  if (!quads.length) return undefined
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const quad of quads) for (const p of quad[bounds]) {
    left = Math.min(left, p.x); top = Math.min(top, p.y)
    right = Math.max(right, p.x); bottom = Math.max(bottom, p.y)
  }
  const x = Math.max(1, right - left + 4)
  const y = Math.max(1, bottom - top + 4)
  const scale = Math.min(2, maxSize / Math.max(x, y))
  return { origin: { x: left - 2, y: top - 2 }, extent: { x, y },
    width: Math.min(maxSize, Math.max(1, Math.ceil(x * scale))), height: Math.min(maxSize, Math.max(1, Math.ceil(y * scale))) }
}

