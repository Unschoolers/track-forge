import type { CarId } from '../carId.js'
import { isPaintColor, type PaintColor } from './paintColors.js'
import { periodIds } from './quests.js'

export type ForgeLane = 'free' | 'founder'
export type ForgeReward =
  | { readonly kind: 'spin' }
  | { readonly kind: 'card'; readonly car: CarId; readonly rarity: 'Common' | 'Legendary' }
  | { readonly kind: 'reaction'; readonly id: 'happy-santa' | 'cheeky-snowman' }
  | { readonly kind: 'sleigh' }
export interface ForgeSpin { readonly seasonId: string; readonly day: number; readonly lane: ForgeLane }
export interface ForgeProgress {
  readonly seasonId: string
  readonly days: readonly number[]
  readonly spins: readonly (ForgeSpin & { readonly color: PaintColor })[]
}
export const FORGE_PASS = {
  id: 'winter-legends-2026',
  title: 'Winter Legends',
  startsAt: Date.UTC(2026, 11, 25),
  endsAt: Date.UTC(2027, 0, 22),
  levels: 20,
} as const
export const FORGE_LANES = ['free', 'founder'] as const
const cars = ['blue', 'green', 'red', 'yellow'] as const
export function forgeReward(day: number, lane: ForgeLane): ForgeReward | undefined {
  if (!Number.isInteger(day) || day < 0 || day > FORGE_PASS.levels) return undefined
  if (day === 0) return lane === 'founder' ? { kind: 'reaction', id: 'happy-santa' } : undefined
  if (day === 10 && lane === 'free') return { kind: 'reaction', id: 'cheeky-snowman' }
  if (day === FORGE_PASS.levels && lane === 'founder') return { kind: 'sleigh' }
  const car = cars[(day - (lane === 'free' ? 1 : 4)) / 4]
  return car ? { kind: 'card', car, rarity: lane === 'free' ? 'Common' : 'Legendary' } : { kind: 'spin' }
}

export function isForgeActive(now: number): boolean {
  return now >= FORGE_PASS.startsAt && now < FORGE_PASS.endsAt
}

export function forgeSpinSourceId(spin: ForgeSpin): string {
  return `event:forge:${spin.seasonId}:${spin.day}:${spin.lane}`
}

export function forgeSpinCount(progress: ForgeProgress): number {
  let earned = 0
  for (let day = 1; day <= progress.days.length; day++) {
    for (const lane of FORGE_LANES) if (forgeReward(day, lane)?.kind === 'spin') earned++
  }
  return earned - progress.spins.length
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isForgeSpin(value: unknown): value is ForgeSpin {
  return record(value) && value.seasonId === FORGE_PASS.id && typeof value.day === 'number' &&
    (value.lane === 'free' || value.lane === 'founder') && forgeReward(value.day, value.lane)?.kind === 'spin'
}

function validDays(days: unknown): days is number[] {
  const start = periodIds(FORGE_PASS.startsAt).daily
  const end = periodIds(FORGE_PASS.endsAt).daily
  return Array.isArray(days) && days.length <= FORGE_PASS.levels && new Set(days).size === days.length &&
    days.every(day => typeof day === 'number' && Number.isInteger(day) && day >= start && day < end)
}

export function decodeForgeProgress(value: unknown): ForgeProgress | undefined {
  if (!record(value) || value.seasonId !== FORGE_PASS.id || !validDays(value.days) ||
    !Array.isArray(value.spins) || value.spins.length > value.days.length * FORGE_LANES.length) return undefined
  const spins: ForgeProgress['spins'][number][] = []
  const redeemed = new Set<string>()
  for (const spin of value.spins) {
    if (!isForgeSpin(spin) || spin.day > value.days.length || !('color' in spin) || !isPaintColor(spin.color)) return undefined
    const key = forgeSpinSourceId(spin)
    if (redeemed.has(key)) return undefined
    redeemed.add(key)
    spins.push({ seasonId: FORGE_PASS.id, day: spin.day, lane: spin.lane, color: spin.color })
  }
  return { seasonId: FORGE_PASS.id, days: value.days, spins }
}
