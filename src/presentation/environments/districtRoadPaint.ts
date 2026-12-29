import { isGroundLevelAsphalt } from './circuitEdgePaint'
import type { SceneryZones } from '@/domain/track/sceneryZones'
import { districtRoadStyles, type DistrictMix } from './districtRoad'
import type { RoadRibbonQuad } from './roadRibbonQuads'
import { fillRoadPolygon } from './roadShoulder'
import { repeatPattern } from './terrainBitmapPrimitives'

export type DistrictStrips = Readonly<Record<keyof DistrictMix, HTMLCanvasElement>>
const HALF = .5
const FINISH = { stone: .96, commercial: .58, docks: .72 }
const MATERIALS = ['commercial', 'docks', 'stone'] as const

/** Sample each shared quad once per committed layer. Tile identities include
 * only the local weights. No path, saved surface or collision data changes. */
export function districtRoadPaint(zones?: SceneryZones, strips?: () => DistrictStrips) {
  const sample = districtRoadStyles(zones)
  if (!sample || !strips) return
  const weights = new WeakMap<RoadRibbonQuad, DistrictMix | undefined>()
  const blend = (quad: RoadRibbonQuad) => {
    if (!isGroundLevelAsphalt(quad.from) || quad.blend) return
    if (!weights.has(quad)) {
      const { from, to } = quad
      weights.set(quad, sample({ x: (from.x + to.x) * HALF, y: (from.y + to.y) * HALF }))
    }
    return weights.get(quad)
  }
  return {
    key: (items: readonly RoadRibbonQuad[]) => JSON.stringify(items.map(blend)),
    painter: (context: CanvasRenderingContext2D) => {
      const patterns = new Map<keyof DistrictMix, CanvasPattern>()
      return (quad: RoadRibbonQuad, transform: DOMMatrix2DInit) => {
        const mix = blend(quad)
        if (!mix) return
        const opacity = context.globalAlpha
        for (const id of MATERIALS) {
          if (!mix[id]) continue
          const pattern = patterns.get(id) ?? repeatPattern(context, strips()[id])
          patterns.set(id, pattern)
          pattern.setTransform(transform)
          context.globalAlpha = opacity * mix[id] * FINISH[id]
          context.fillStyle = pattern
          fillRoadPolygon(context, quad.road, quad)
        }
        context.globalAlpha = opacity
      }
    },
  }
}
