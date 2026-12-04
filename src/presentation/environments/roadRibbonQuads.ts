import type { SurfaceId, Vector2 } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { RoadRibbonSample } from '@/domain/track/trackGeometry'
import { terrainRoadShadow } from '@/phaser/rendering/lighting'

export interface RoadRibbonQuad {
  readonly surface: SurfaceId
  readonly grade: number
  readonly terrainShadow?: number
  readonly from: RoadRibbonSample['center']
  readonly to: RoadRibbonSample['center']
  readonly edge: readonly [Vector2, Vector2, Vector2, Vector2]
  readonly road: readonly [Vector2, Vector2, Vector2, Vector2]
}

const ribbonCache = new WeakMap<readonly RoadRibbonSample[], { path: RoadPath; quads: readonly RoadRibbonQuad[] }>()

export function buildRoadRibbonQuads(
  path: RoadPath,
  ribbon: readonly RoadRibbonSample[],
): readonly RoadRibbonQuad[] {
  const cached = ribbonCache.get(ribbon)
  if (cached?.path === path) return cached.quads
  const hasHills = path.terrainSurface.contours.some(contour => contour.kind === 'hill')
  const count = path.closed ? ribbon.length : ribbon.length - 1
  const quads: RoadRibbonQuad[] = []
  for (let index = 0; index < count; index += 1) {
    const current = ribbon[index]
    const next = ribbon[(index + 1) % ribbon.length]
    if (!current || !next) continue
    const midpoint = { x: (current.center.x + next.center.x) / 2, y: (current.center.y + next.center.y) / 2 }
    const terrainShadow = hasHills
      ? terrainRoadShadow(path.terrainSurface, midpoint, path.terrainSurface.heightAt(midpoint))
      : 0
    quads.push({
      ...(terrainShadow > 0 ? { terrainShadow } : {}),
      surface: current.surface,
      grade: (current.grade + next.grade) / 2,
      from: current.center,
      to: path.closed && index === count - 1 ? { ...next.center, distance: path.totalLength } : next.center,
      edge: [
        current.edgeLeft,
        next.edgeLeft,
        next.edgeRight,
        current.edgeRight,
      ],
      road: [current.left, next.left, next.right, current.right],
    })
  }
  ribbonCache.set(ribbon, { path, quads })
  return quads
}

