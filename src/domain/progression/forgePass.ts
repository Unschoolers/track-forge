import { FORGE_PASS, SEASON_CHAMPIONSHIP } from './winterEdition.js'
import type { CarId } from '../carId.js'
import { isPaintColor, type PaintColor } from './paintColors.js'
import { completedQuests, periodIds, type QuestProgress } from './quests.js'
import { isWeeklyCupId } from '../race/weeklyEvents.js'

export type ForgeLane = 'free' | 'founder'
export type ForgeReward =
  | { readonly kind: 'spin' }
  | { readonly kind: 'card'; readonly car: CarId; readonly rarity: 'Common' | 'Legendary' }
  | { readonly kind: 'reaction'; readonly id: 'happy-santa' | 'cheeky-snowman' }
  | { readonly kind: 'sleigh' }
export interface ForgeSpin { readonly seasonId: string; readonly day: number; readonly lane: ForgeLane }
export const FORGE_SPIN_BATCH_SIZE = 10
export interface ForgeProgress {
  readonly seasonId: string
  readonly days: readonly number[]
  readonly cups?: readonly number[]
  /** Evidence accepted only inside an authorized, isolated rehearsal. */
  readonly rehearsal?: { readonly dailyDays: readonly number[]; readonly adminLevels: number }
  readonly spins: readonly (ForgeSpin & { readonly color: PaintColor })[]
}
export { FORGE_PASS } from './winterEdition.js'
export const FORGE_LANES = ['free', 'founder'] as const
export const FORGE_DAILY_QUESTS = 3
const SNOWMAN_DAY = 10
const CARD_INTERVAL = 4
const cars = ['blue', 'green', 'red', 'yellow'] as const
export function forgeReward(day: number, lane: ForgeLane): ForgeReward | undefined {
  if (!Number.isInteger(day) || day < 0 || day > FORGE_PASS.levels) return undefined
  if (day === 0) return lane === 'founder' ? { kind: 'reaction', id: 'happy-santa' } : undefined
  if (day === SNOWMAN_DAY && lane === 'free') return { kind: 'reaction', id: 'cheeky-snowman' }
  if (day === FORGE_PASS.levels && lane === 'founder') return { kind: 'sleigh' }
  const car = cars[(day - (lane === 'free' ? 1 : CARD_INTERVAL)) / CARD_INTERVAL]
  return car ? { kind: 'card', car, rarity: lane === 'free' ? 'Common' : 'Legendary' } : { kind: 'spin' }
}

/** The pass road, collectible backs and Studio all use the published level/track slots. */
export const FORGE_REWARD_SLOTS = Array.from({ length: FORGE_PASS.levels + 1 }, (_, day) =>
  FORGE_LANES.map(lane => ({ day, lane, reward: forgeReward(day, lane) }))).flat()

export function forgeCardSlot(car: CarId, rarity: Extract<ForgeReward, { kind: 'card' }>['rarity']) {
  const slot = FORGE_REWARD_SLOTS.find(({ reward }) => reward?.kind === 'card' && reward.car === car && reward.rarity === rarity)
  if (!slot) throw new Error('Missing pass level for season card.')
  return slot
}

export function isForgeActive(now: number): boolean {
  return typeof now === 'number' && now >= FORGE_PASS.startsAt && now < FORGE_PASS.endsAt
}

export function forgeLevel(progress: Pick<ForgeProgress, 'days' | 'cups' | 'rehearsal'> | undefined): number {
  return progress ? progress.days.length + (progress.cups?.length ?? 0) +
    (progress.rehearsal?.dailyDays.length ?? 0) + (progress.rehearsal?.adminLevels ?? 0) : 0
}

function enrollForgePass(): ForgeProgress {
  return { seasonId: FORGE_PASS.id, days: [], spins: [] }
}

/** Use after a qualifying activity. Granting the resulting rewards remains server-only. */
export function advanceForgeProgress(current: ForgeProgress | undefined, daily: QuestProgress, now: number): ForgeProgress | undefined {
  if (!isForgeActive(now) || daily.id !== periodIds(now).daily) return current
  const pass = current ?? enrollForgePass()
  if (forgeLevel(pass) >= FORGE_PASS.levels || pass.days.includes(daily.id) ||
      completedQuests(daily, 'daily') < FORGE_DAILY_QUESTS) return pass
  return { ...pass, days: [...pass.days, daily.id] }
}

export function advanceForgeCupProgress(current: ForgeProgress | undefined, cup: number, receivedAt: number): ForgeProgress | undefined {
  if (!isForgeActive(receivedAt) || !isWeeklyCupId(cup)) return current
  const pass = current ?? enrollForgePass()
  if (forgeLevel(pass) >= FORGE_PASS.levels || pass.cups?.includes(cup)) return pass
  return { ...pass, cups: [...(pass.cups ?? []), cup] }
}

export function forgeSpinSourceId(spin: ForgeSpin): string {
  return `event:forge:${spin.seasonId}:${spin.day}:${spin.lane}`
}

export function forgeSpinCount(progress: ForgeProgress, advanced = true): number {
  let earned = 0
  for (let day = 1; day <= forgeLevel(progress); day++) {
    for (const lane of FORGE_LANES) if ((advanced || lane === 'free') && forgeReward(day, lane)?.kind === 'spin') earned++
  }
  return earned - progress.spins.filter(spin => advanced || spin.lane === 'free').length
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isForgeSpin(value: unknown): value is ForgeSpin {
  return record(value) && value.seasonId === FORGE_PASS.id && typeof value.day === 'number' &&
    (value.lane === 'free' || value.lane === 'founder') && forgeReward(value.day, value.lane)?.kind === 'spin'
}

/** A batch names ten distinct earned slots. Eligibility is checked against server progress. */
export function decodeForgeSpinBatch(value: unknown): readonly ForgeSpin[] | undefined {
  if (!Array.isArray(value) || value.length !== FORGE_SPIN_BATCH_SIZE) return undefined
  const spins: ForgeSpin[] = []
  const sources = new Set<string>()
  for (const spin of value) {
    if (!isForgeSpin(spin) || Object.keys(spin).length !== 3) return undefined
    const source = forgeSpinSourceId(spin)
    if (sources.has(source)) return undefined
    sources.add(source)
    spins.push(spin)
  }
  return spins
}

function validDays(days: unknown): days is number[] {
  const start = periodIds(FORGE_PASS.startsAt).daily
  const end = periodIds(FORGE_PASS.endsAt).daily
  return Array.isArray(days) && days.length <= FORGE_PASS.levels && new Set(days).size === days.length &&
    days.every(day => typeof day === 'number' && Number.isInteger(day) && day >= start && day < end)
}

function validCups(cups: unknown, remaining: number): cups is number[] {
  return Array.isArray(cups) && cups.length <= remaining && new Set(cups).size === cups.length && cups.every(isWeeklyCupId)
}

function decodeSpins(value: unknown, level: number): ForgeProgress['spins'] | undefined {
  if (!Array.isArray(value) || value.length > level * FORGE_LANES.length) return undefined
  const spins: ForgeProgress['spins'][number][] = []
  const redeemed = new Set<string>()
  for (const spin of value) {
    if (!isForgeSpin(spin) || spin.day > level || !('color' in spin) || !isPaintColor(spin.color)) return undefined
    const key = forgeSpinSourceId(spin)
    if (redeemed.has(key)) return undefined
    redeemed.add(key)
    spins.push({ seasonId: FORGE_PASS.id, day: spin.day, lane: spin.lane, color: spin.color })
  }
  return spins
}

function decodeRehearsal(value: unknown): ForgeProgress['rehearsal'] | undefined {
  if (!record(value) || Object.keys(value).length !== 2 || !Array.isArray(value.dailyDays) ||
      !Number.isSafeInteger(value.adminLevels) || typeof value.adminLevels !== 'number' || value.adminLevels < 0) return undefined
  const firstSeasonDay = periodIds(FORGE_PASS.startsAt).daily
  const days = value.dailyDays
  if (days.length > FORGE_PASS.levels || new Set(days).size !== days.length ||
      !days.every(day => typeof day === 'number' && Number.isSafeInteger(day) && day >= 0 && day < firstSeasonDay)) return undefined
  return { dailyDays: days, adminLevels: value.adminLevels }
}

export function decodeForgeProgress(value: unknown, allowRehearsal = false): ForgeProgress | undefined {
  if (!record(value) || value.seasonId !== FORGE_PASS.id || !validDays(value.days)) return undefined
  const { days, cups } = value
  if (cups !== undefined && !validCups(cups, FORGE_PASS.levels - days.length)) return undefined
  const rehearsal = value.rehearsal === undefined ? undefined : allowRehearsal ? decodeRehearsal(value.rehearsal) : undefined
  if (value.rehearsal !== undefined && !rehearsal) return undefined
  if (rehearsal && cups?.some(cup => !SEASON_CHAMPIONSHIP.weeks.some(week => week === cup))) return undefined
  const credits = { days, ...(cups === undefined ? {} : { cups }), ...(rehearsal ? { rehearsal } : {}) }
  if (forgeLevel(credits) > FORGE_PASS.levels) return undefined
  const spins = decodeSpins(value.spins, forgeLevel(credits))
  return spins ? { seasonId: FORGE_PASS.id, ...credits, spins } : undefined
}
