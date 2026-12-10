import type { CarId, DifficultyId } from '@/domain/model'

export interface CareerRaceStart {
  readonly content: string
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly mode: 'normal' | 'ghost' | 'time-trial'
  readonly laps: number
  readonly personalGhost: boolean
}

export interface CareerRaceFinish {
  readonly raceId: string
  readonly elapsedMs: number
  readonly competitiveWin: boolean
  readonly recoveryFree: boolean
  readonly ghostBeaten: boolean
}

export interface CareerRaceReceipt {
  readonly raceId: string
  readonly xp: number
  readonly newStars: number
  readonly totalXp: number
}

export type CareerRunStatus =
  | { readonly kind: 'pending' }
  | { readonly kind: 'confirmed'; readonly receipt: CareerRaceReceipt }
  | { readonly kind: 'unavailable'; readonly message: string }

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function integer(value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum
}

export function decodeCareerRaceId(value: unknown): string {
  if (!object(value) || typeof value.raceId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.raceId))
    throw new Error('Invalid Career race authorization.')
  return value.raceId
}

export function decodeCareerReceipt(value: unknown, expectedId: string): CareerRaceReceipt {
  if (!object(value) || decodeCareerRaceId(value) !== expectedId || !integer(value.xp, 1900) ||
      !integer(value.newStars, 5) || !integer(value.totalXp) || value.totalXp < value.xp)
    throw new Error('Invalid Career race receipt.')
  return { raceId: expectedId, xp: value.xp, newStars: value.newStars, totalXp: value.totalXp }
}
