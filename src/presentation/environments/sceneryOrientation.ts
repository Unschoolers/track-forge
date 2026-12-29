import { sceneryRotation, type SceneryFacing } from '@/domain/track/sceneryTransform'
import { hasDistinctSides, isMirroredAngle, isOverheadCityProp } from './sceneryView'
import type { PropSpriteKind, ScenerySpriteKind } from './sceneryBitmapArt'
import type { SceneryProp, SceneryPropKind } from '@/domain/track/trackEnvironment'

// A painted elevation has a top and a base. Only overhead artwork can turn
// with the ground without tipping over as the race camera follows a bend.
const artwork = {
  'grass-shrub': false, 'grass-wildflowers': false, 'grass-boulder': false, 'grass-log': false,
  'city-trash-bin': false, 'city-bus-stop': false, 'city-house': false, 'city-building': false,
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

export function usesMirroredSide(kind: SceneryPropKind, facing?: SceneryProp['facing']): boolean {
  return (facing === 'west' || facing === 'east') && !hasDistinctSides(kind) && !isOverheadCityProp(kind)
}

export function mirroredProp(kind: SceneryPropKind, angle: number, facing?: SceneryProp['facing']): boolean {
  if (usesMirroredSide(kind, facing)) return facing === 'east'
  return isMirroredAngle(angle)
}

const FULL_TURN = 360
const SCENERY_FACING_ANGLES = { south: 0, west: 90, north: 180, east: 270 } as const satisfies Record<SceneryFacing, number>

export function sceneryFacingRotation(rotation: number, facing?: SceneryFacing): number {
  return (rotation + SCENERY_FACING_ANGLES[facing ?? 'south']) % FULL_TURN
}

/** Interpret angles on upright art as mirroring. City props use both authored turns in world space. */
export function propOrientation(prop: SceneryProp, frame: PropSpriteKind) {
  if (isOverheadCityProp(prop.kind)) {
    const rotation = sceneryRotation({ rotation: sceneryFacingRotation(prop.rotation ?? 0, prop.facing) })
    return { upright: false, rotation, mirrored: false }
  }
  const upright = isUprightFrame(prop.kind, frame)
  return { upright, rotation: upright ? 0 : sceneryRotation(prop), mirrored: upright && mirroredProp(prop.kind, prop.rotation ?? 0, prop.facing) }
}
