import type { Vector2 } from '@/domain/geometry/vector2'
import { SCENERY_SCALE_STEP, type SceneryTransform } from '@/domain/track/sceneryTransform'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'

const COORDINATE_PRECISION = 16
const POSITION_HASH = {
  x: 0x85ebca77,
  y: 0xc2b2ae3d,
  salt: 0x9e3779b9,
  firstMix: 0x21f0aaad,
  secondMix: 0x735a2d97,
  mixShift: 15,
}
const SAMPLE_BITS = 16
const SAMPLE_MASK = 0xffff
const PERCENT = 100
const MIN_SCALE_PERCENT = 90
const SCALE_SAMPLES = 5
const FULL_TURN = 360
const HALF_TURN = 180
const MIN_OVERHEAD_TILT = -15
const MAX_OVERHEAD_TILT = 15
const OVERHEAD_ROTATIONS = MAX_OVERHEAD_TILT - MIN_OVERHEAD_TILT + 1

function transformHash({ x, y }: Vector2): number {
  // Mix both axes before taking buckets, so regular editor rows and grids
  // do not inherit the low-bit patterns of their world coordinates.
  const seed = Math.imul(Math.round(x * COORDINATE_PRECISION), POSITION_HASH.x) +
    Math.imul(Math.round(y * COORDINATE_PRECISION), POSITION_HASH.y) + POSITION_HASH.salt
  let mixed = Math.imul(seed ^ (seed >>> SAMPLE_BITS), POSITION_HASH.firstMix)
  mixed = Math.imul(mixed ^ (mixed >>> POSITION_HASH.mixShift), POSITION_HASH.secondMix)
  return mixed ^ (mixed >>> POSITION_HASH.mixShift)
}

/** Subtle variation to author at placement, independent of the artwork choice. */
export function naturalSceneryTransform(kind: SceneryPropKind | 'tree', position: Vector2): SceneryTransform {
  const upright = kind === 'desert-cactus'
  if (!upright && kind !== 'tree' && kind !== 'grass-shrub' && kind !== 'grass-wildflowers') return {}

  const hash = transformHash(position)
  const scaleStep = (hash & SAMPLE_MASK) % SCALE_SAMPLES
  const angle = hash >>> SAMPLE_BITS
  const rotation = upright
    ? (angle & 1) * HALF_TURN
    : (FULL_TURN + MIN_OVERHEAD_TILT + angle % OVERHEAD_ROTATIONS) % FULL_TURN

  return { rotation, scale: (MIN_SCALE_PERCENT + scaleStep * (SCENERY_SCALE_STEP * PERCENT)) / PERCENT }
}
