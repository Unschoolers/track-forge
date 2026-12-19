import { isCarId, type CarId } from '../carId.js'

export const VINTAGE_SKIN_ID = 'yellow:vintage'
export const MONSTER_TRUCK_SKIN_ID = 'green:monster-truck'
export const SLEIGH_SKIN_ID = 'green:santas-sleigh'
export type BundledVehicleSkinId = typeof VINTAGE_SKIN_ID | typeof MONSTER_TRUCK_SKIN_ID | typeof SLEIGH_SKIN_ID
export type StudioSkinId = `studio:${string}@${string}`
export type VehicleSkinId = BundledVehicleSkinId | StudioSkinId
export type VehiclePreviewSkinId = BundledVehicleSkinId

/** The revision travels with the reward through settlement, equipment and replays. */
export function parseStudioSkinId(value: unknown): { id: string; revision: string; car: CarId } | undefined {
  if (typeof value !== 'string' || value.length > 152) return undefined
  const match = /^studio:(([a-z]+):[a-z0-9]+(?:[-:][a-z0-9]+)*)@([a-f0-9]{64})$/.exec(value)
  if (!match?.[1] || !isCarId(match[2]) || !match[3]) return undefined
  return { id: match[1], car: match[2], revision: match[3] }
}

export function isStudioSkinId(value: unknown): value is StudioSkinId {
  return parseStudioSkinId(value) !== undefined
}

export function studioSkinId(id: string, revision: string): StudioSkinId {
  const key = `studio:${id}@${revision}` as const
  if (!isStudioSkinId(key)) throw new Error('Invalid Studio skin revision')
  return key
}
