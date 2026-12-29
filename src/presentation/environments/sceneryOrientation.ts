import { sceneryRotation, type SceneryFacing } from '@/domain/track/sceneryTransform'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'

const QUARTER_TURN = 90
const THREE_QUARTER_TURN = 270
const FULL_TURN = 360
const SCENERY_FACING_ANGLES = { south: 0, west: 90, north: 180, east: 270 } as const satisfies Record<SceneryFacing, number>

/** Desert plants retain their elevation artwork as the camera turns. */
export function canStandUpright(kind: SceneryPropKind): boolean {
  return kind === 'desert-cactus' || kind === 'desert-rock-spire'
}

export function sceneryFacingRotation(rotation: number, facing?: SceneryFacing): number {
  return (rotation + SCENERY_FACING_ANGLES[facing ?? 'south']) % FULL_TURN
}

interface SceneryHeading {
  readonly kind: SceneryPropKind
  readonly rotation?: number | undefined
  readonly facing?: SceneryFacing | undefined
}

export function propOrientation({ kind, rotation = 0, facing }: SceneryHeading) {
  if (canStandUpright(kind)) {
    return { upright: true, rotation: 0, mirrored: rotation >= QUARTER_TURN && rotation < THREE_QUARTER_TURN }
  }
  return { upright: false, rotation: sceneryRotation({ rotation: sceneryFacingRotation(rotation, facing) }), mirrored: false }
}
