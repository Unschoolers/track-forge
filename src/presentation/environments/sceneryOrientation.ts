import { sceneryRotation } from '@/domain/track/sceneryTransform'
import type { PropSpriteKind, ScenerySpriteKind } from './sceneryBitmapArt'
import type { SceneryProp, SceneryPropKind } from '@/domain/track/trackEnvironment'

// A painted elevation has a top and a base. Only overhead artwork can turn
// with the ground without tipping over as the race camera follows a bend.
const artwork = {
  'grass-shrub': false, 'grass-wildflowers': false, 'grass-boulder': false, 'grass-log': false,
  'city-trash-bin': true, 'city-bus-stop': true, 'city-house': true, 'city-building': true,
  'desert-cactus': true, 'desert-boulder': false, 'desert-rock-cluster': false, 'desert-rock-spire': true,
  'kids-blocks': true, 'kids-teddy': true, 'kids-crayons': 'kids-crayons-4', 'kids-book': false,
  'kids-dinosaur': true, 'kids-top': true,
} satisfies Record<SceneryPropKind, boolean | PropSpriteKind>

/** Mixed sets need conservative culling before we resolve the visible frames. */
export function canStandUpright(kind: SceneryPropKind): boolean {
  return artwork[kind] !== false
}

export function isUprightFrame(kind: SceneryPropKind, frame: ScenerySpriteKind): boolean {
  return artwork[kind] === true || artwork[kind] === frame
}

const QUARTER_TURN = 90
const THREE_QUARTER_TURN = 270

export function isMirroredAngle(angle: number): boolean {
  return angle >= QUARTER_TURN && angle < THREE_QUARTER_TURN
}

export function hasDistinctSides(kind: SceneryPropKind): boolean {
  return kind === 'city-house' || kind === 'city-bus-stop' || kind === 'city-building' || kind === 'kids-blocks'
}

export function usesMirroredSide(kind: SceneryPropKind, facing?: SceneryProp['facing']): boolean {
  return (facing === 'west' || facing === 'east') && !hasDistinctSides(kind)
}

export function mirroredProp(kind: SceneryPropKind, angle: number, facing?: SceneryProp['facing']): boolean {
  if (usesMirroredSide(kind, facing)) return facing === 'east'
  return isMirroredAngle(angle)
}

/** Interpret old angles as the nearest of the two facings without rewriting the track. */
export function propOrientation(prop: SceneryProp, frame: PropSpriteKind) {
  const upright = isUprightFrame(prop.kind, frame)
  return { upright, rotation: upright ? 0 : sceneryRotation(prop), mirrored: upright && mirroredProp(prop.kind, prop.rotation ?? 0, prop.facing) }
}
