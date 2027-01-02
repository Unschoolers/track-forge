import type { PlayerTuning } from '@/domain/race/playerTuningContract'
import type { GhostOrigin } from '@/domain/race/ghostRaceConditions'
import { isGhostMasteryReason, validDriverCourse, type DriverXpBreakdown, type GhostMasteryReason } from '@/domain/progression/driverXp'
import type { CarId, DifficultyId } from '@/domain/model'

export interface CareerRaceStart {
  readonly content: string
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly mode: 'normal' | 'ghost' | 'time-trial'
  readonly laps: number
  readonly tuningUsed?: PlayerTuning | null
  readonly personalGhost: boolean
  readonly ghostOrigin?: GhostOrigin
  readonly ghostTime?: number
  readonly personalGhostTime?: number
}

export interface CareerRaceFinish {
  readonly raceId: string
  readonly elapsedMs: number
  readonly playerTime?: number
  readonly competitiveWin: boolean
  readonly recoveryFree: boolean
  readonly ghostBeaten: boolean
}

export type CareerXpBreakdown = DriverXpBreakdown & { readonly hourlyWithheld: number }

export interface CareerRaceReceipt {
  readonly breakdown?: CareerXpBreakdown
  readonly details?: { readonly course: string; readonly ghostMastery: GhostMasteryReason }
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

export function decodeCareerXpBreakdown(value: unknown): CareerXpBreakdown | undefined {
  if (!object(value)) return undefined
  const { finish, win, hardWin, cleanFinish, beatPersonalGhost, masteryStars, fullMastery, hourlyWithheld } = value
  if (!integer(finish) || !integer(win) || !integer(hardWin) || !integer(cleanFinish) ||
      !integer(beatPersonalGhost) || !integer(masteryStars) || !integer(fullMastery) || !integer(hourlyWithheld)) return undefined
  return { finish, win, hardWin, cleanFinish, beatPersonalGhost, masteryStars, fullMastery, hourlyWithheld }
}

function decodeCareerReceiptDetails(value: unknown): CareerRaceReceipt['details'] {
  if (!object(value) || !validDriverCourse(value.course) || !isGhostMasteryReason(value.ghostMastery)) return undefined
  return { course: value.course, ghostMastery: value.ghostMastery }
}

export function decodeCareerReceipt(value: unknown, expectedId: string): CareerRaceReceipt {
  if (!object(value) || decodeCareerRaceId(value) !== expectedId || !integer(value.xp, 1900) ||
      !integer(value.newStars, 5) || !integer(value.totalXp) || value.totalXp < value.xp)
    throw new Error('Invalid Career race receipt.')
  const breakdown = decodeCareerXpBreakdown(value.breakdown)
  const details = decodeCareerReceiptDetails(value.details)
  if (value.breakdown !== undefined && !breakdown) console.warn('Invalid Career XP diagnostic breakdown.')
  if (value.details !== undefined && !details) console.warn('Invalid Career receipt diagnostic details.')
  return { raceId: expectedId, xp: value.xp, newStars: value.newStars, totalXp: value.totalXp,
    ...(breakdown ? { breakdown } : {}), ...(details ? { details } : {}) }
}
