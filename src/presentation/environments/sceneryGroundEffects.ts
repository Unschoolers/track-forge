import type { LightingMode } from '@/domain/model'
import { sceneryRotation } from '@/domain/track/sceneryTransform'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'
import { isOverheadBuilding, type SceneryViewProp } from './sceneryView'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { sceneryFacingRotation } from './sceneryOrientation'
import type { SceneryPrimitive } from './types'

// Apparent height relative to the authored sprite width, independent of collision.
const FOOTPRINT = { width: .62, depth: .52 }
const PROP_RELIEF = {
  'grass-shrub': .13, 'grass-wildflowers': .06, 'grass-boulder': .12, 'grass-log': .08,
  'city-trash-bin': .14, 'city-bus-stop': .15, 'city-house': .18, 'city-building': .24,
  'desert-cactus': .19, 'desert-rock-spire': .22, 'desert-rock-cluster': .1, 'desert-boulder': .13,
  'kids-blocks': .14, 'kids-teddy': .16, 'kids-crayons': .04, 'kids-book': .04,
  'kids-dinosaur': .15, 'kids-top': .11,
} satisfies Record<SceneryPropKind, number>

export function sceneryShadowCenter(prop: Pick<SceneryViewProp, 'x' | 'y' | 'kind'> & { size: number }) {
  return projectSunShadow(prop, prop.size * PROP_RELIEF[prop.kind])
}

interface EntrancePool {
  readonly color: number
  readonly offset: number
  readonly width: number
  readonly depth: number
}

const ENTRANCE_POOLS: Readonly<Partial<Record<SceneryPropKind, EntrancePool>>> = {
  'city-house': { color: 0xffa758, offset: .65, width: .64, depth: .43 },
  'city-bus-stop': { color: 0xffd171, offset: .56, width: .84, depth: .39 },
  'city-building': { color: 0x77dce9, offset: .63, width: .66, depth: .44 },
}

const POOL_FALLOFF = [
  { scale: 1, alpha: .045 },
  { scale: .8, alpha: .065 },
  { scale: .59, alpha: .09 },
  { scale: .36, alpha: .13 },
] as const

function appendEntrancePool(
  primitives: SceneryPrimitive[], prop: SceneryViewProp, radius: number, roofAngle: number,
): void {
  const pool = ENTRANCE_POOLS[prop.kind]
  if (!pool) return
  const angle = prop.kind === 'city-bus-stop'
    ? sceneryRotation({ rotation: sceneryFacingRotation(0, prop.worldFacing ?? prop.facing) })
    : roofAngle
  const offset = radius * pool.offset
  const x = prop.x - Math.sin(angle) * offset
  const y = prop.y + Math.cos(angle) * offset
  for (const { scale, alpha } of POOL_FALLOFF) {
    primitives.push({
      kind: 'ellipse', x, y, rotation: angle, color: pool.color, alpha,
      radiusX: radius * pool.width * scale, radiusY: radius * pool.depth * scale,
    })
  }
}

/** The Canvas flyover uses an inexpensive projected footprint. The race already
 * draws the matching texture silhouette at this same world-space position. */
function appendRoofShadow(
  primitives: SceneryPrimitive[], prop: SceneryViewProp, radius: number, rotation: number,
): void {
  if (!isOverheadBuilding(prop.kind)) return
  const center = sceneryShadowCenter({ x: prop.x, y: prop.y, kind: prop.kind, size: radius + radius })
  primitives.push({
    kind: 'ellipse', ...center, rotation, color: 0x101534, alpha: .31,
    radiusX: radius * FOOTPRINT.width, radiusY: radius * FOOTPRINT.depth,
  })
}

export function sceneryGroundEffectsFor(lighting: LightingMode, includeRoofShadows: boolean) {
  if (lighting === 'night') return appendEntrancePool
  return includeRoofShadows ? appendRoofShadow : undefined
}
