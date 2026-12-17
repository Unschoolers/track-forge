import { isCarId, type CarId } from '../carId.js'
import { isWeeklyCupId } from '../race/cupLeaderboard.js'
import { WEEKLY_CUP_XP, weeklyCupXpEligible } from './weeklyCupXp.js'

export const MAX_HISTORY_RACES = 32
export const MAX_HISTORY_CUPS = 4096

export interface RaceRewardHistory {
  readonly raceId: string
  readonly xp: number
  readonly newStars: number
  readonly at?: number
  readonly car?: CarId
  readonly mode?: 'normal' | 'ghost' | 'time-trial'
}

export interface CupRewardHistory {
  readonly week: number
  readonly xp: number
  readonly settled: boolean
}

export interface ProgressionHistory {
  readonly races: readonly RaceRewardHistory[]
  readonly cups: readonly CupRewardHistory[]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function decodeRace(value: unknown): RaceRewardHistory | undefined {
  if (!record(value)) return undefined
  const { raceId, xp, newStars, at, car, mode } = value
  if (typeof raceId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(raceId) ||
      !nonnegative(xp) || !nonnegative(newStars)) return undefined
  if (at !== undefined && (!nonnegative(at) || !Number.isFinite(new Date(at).getTime()))) return undefined
  if (car !== undefined && !isCarId(car)) return undefined
  if (mode !== undefined && mode !== 'normal' && mode !== 'ghost' && mode !== 'time-trial') return undefined
  return { raceId, xp, newStars, ...(at === undefined ? {} : { at }),
    ...(car === undefined ? {} : { car }), ...(mode === undefined ? {} : { mode }) }
}

function decodeCup(value: unknown): CupRewardHistory | undefined {
  if (!record(value)) return undefined
  const { week, xp, settled } = value
  if (typeof week !== 'number' || !isWeeklyCupId(week) || !weeklyCupXpEligible(week) ||
      typeof settled !== 'boolean' || !nonnegative(xp)) return undefined
  if (settled ? !Object.values(WEEKLY_CUP_XP).some(amount => amount === xp) : xp !== WEEKLY_CUP_XP.Common) return undefined
  return { week, xp, settled }
}

function decodeUnique<T>(values: unknown, limit: number, decode: (value: unknown) => T | undefined, key: (item: T) => string | number): T[] | undefined {
  if (!Array.isArray(values) || values.length > limit) return undefined
  const result: T[] = []
  const seen = new Set<string | number>()
  for (const raw of values) {
    const item = decode(raw)
    if (!item || seen.has(key(item))) return undefined
    seen.add(key(item))
    result.push(item)
  }
  return result
}

export function decodeProgressionHistory(value: unknown): ProgressionHistory | undefined {
  if (!record(value)) return undefined
  const races = decodeUnique(value.races, MAX_HISTORY_RACES, decodeRace, item => item.raceId)
  const cups = decodeUnique(value.cups, MAX_HISTORY_CUPS, decodeCup, item => item.week)
  return races && cups ? { races, cups } : undefined
}
