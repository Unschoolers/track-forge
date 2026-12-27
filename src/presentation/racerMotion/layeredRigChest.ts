export interface LayeredRigChestMotion {
  readonly idle: number
  readonly tap: number
}

export const MAX_CHEST_MOTION = 100
const DEFAULT_CHEST_MOTION = { idle: 65, tap: 90 } as const

export function chestSide(id: string): 'left' | 'right' | undefined {
  if (id === 'LB' || id === 'leftChest') return 'left'
  if (id === 'RB' || id === 'rightChest') return 'right'
  return undefined
}

export function chestMotion(joint: { readonly id: string; readonly motion?: LayeredRigChestMotion }): LayeredRigChestMotion | undefined {
  return chestSide(joint.id) ? joint.motion ?? DEFAULT_CHEST_MOTION : undefined
}
