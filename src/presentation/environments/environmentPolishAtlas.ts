import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

/** Each sheet holds one kind of material in the same environment order. */
export const MATERIAL_CELLS = {
  grass: [0, 0], desert: [1, 0], cityscape: [0, 1], 'kids-room': [1, 1],
} as const satisfies Record<TrackEnvironmentId, readonly [number, number]>

export const MATERIAL_SIZE = { water: 512, slope: 512, summit: 512, bridge: 256, patch: 256 } as const
export const MEADOW_WATER_SIZE = 1024
export type MaterialSheet = keyof typeof MATERIAL_SIZE

export function validatePolishAtlas(material: MaterialSheet, width: number, height: number): void {
  const side = MATERIAL_SIZE[material] * 2
  if (width !== side || height !== side) throw new Error(`Unexpected ${material} atlas dimensions`)
}

export function validateMeadowWaterDimensions(width: number, height: number): void {
  if (width !== MEADOW_WATER_SIZE || height !== MEADOW_WATER_SIZE) throw new Error('Unexpected Meadow water dimensions')
}
