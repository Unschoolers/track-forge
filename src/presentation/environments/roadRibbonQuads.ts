import { roadSurfaceBlends, type RoadSurfaceBlend } from './roadSurfaceBlend'
import type { SurfaceId, Vector2 } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { buildRoadRibbon, type RoadRibbonSample } from '@/domain/track/trackGeometry'
import { terrainRoadShadow } from '@/phaser/rendering/lighting'

export interface RoadRibbonQuad {
  readonly surface: SurfaceId
  readonly blend?: RoadSurfaceBlend | undefined
  readonly grade: number
  readonly terrainShadow?: number
  readonly terrainHeight?: number
  readonly from: RoadRibbonSample['center']
  readonly to: RoadRibbonSample['center']
  readonly edge: readonly [Vector2, Vector2, Vector2, Vector2]
  readonly road: readonly [Vector2, Vector2, Vector2, Vector2]
}

const ribbonCache = new WeakMap<readonly RoadRibbonSample[], { path: RoadPath; quads: readonly RoadRibbonQuad[] }>()

function roadTerrainLighting({ terrainSurface }: RoadPath, from: Vector2, to: Vector2) {
  const midpoint = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
  const terrainHeight = terrainSurface.heightAt(midpoint)
  const terrainShadow = terrainRoadShadow(terrainSurface, midpoint, terrainHeight)
  return {
    ...(terrainHeight > 0 ? { terrainHeight } : {}),
    ...(terrainShadow > 0 ? { terrainShadow } : {}),
  }
}

export function buildRoadRibbonQuads(
  path: RoadPath,
  ribbon: readonly RoadRibbonSample[],
): readonly RoadRibbonQuad[] {
  const cached = ribbonCache.get(ribbon)
  if (cached?.path === path) return cached.quads
  const hasHills = path.terrainSurface.contours.some(contour => contour.kind === 'hill')
  const count = path.closed ? ribbon.length : ribbon.length - 1
  const quads: RoadRibbonQuad[] = []
  const blends = roadSurfaceBlends(path)
  for (let index = 0; index < count; index += 1) {
    const current = ribbon[index]
    const next = ribbon[(index + 1) % ribbon.length]
    if (!current || !next) continue
    const blend = blends.get(index)
    quads.push({
      ...(blend ? { blend } : {}),
      ...(hasHills ? roadTerrainLighting(path, current.center, next.center) : {}),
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
  appendBranchQuads(path, quads)
  ribbonCache.set(ribbon, { path, quads })
  return quads
}


function appendBranchQuads(path: RoadPath, quads: RoadRibbonQuad[]): void {
  for (const arm of path.splits ?? []) {
    for (const quad of buildRoadRibbonQuads(arm.path, buildRoadRibbon(arm.path))) quads.push(quad)
  }
}
