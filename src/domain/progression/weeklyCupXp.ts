import { isWeeklyCupId } from '../race/cupLeaderboard.js'
import { racerCardRarity, type RacerCardRarity } from './racerCards.js'

// December 14, 2026 nominal Cup identity; older settled Cups are not re-awarded.
export const WEEKLY_CUP_XP_START = 20801
// Persisted receipt policy v1. Never edit these values when introducing a later schedule.
const WEEKLY_CUP_XP_V1 = {
  Common: 250,
  Rare: 500,
  'Super Rare': 750,
  Legendary: 1000,
} as const satisfies Record<RacerCardRarity, number>

// The live policy currently uses v1. Future schedules must add an effective-week policy
// and retain v1 for its historical weeks.
export const WEEKLY_CUP_XP = WEEKLY_CUP_XP_V1

export function validHistoricalCupXp(week: number, xp: unknown, settled: boolean): boolean {
  if (!weeklyCupXpEligible(week)) return false
  return settled ? Object.values(WEEKLY_CUP_XP_V1).some(amount => amount === xp) : xp === WEEKLY_CUP_XP_V1.Common
}

export function weeklyCupXpEligible(week: number): boolean {
  return isWeeklyCupId(week) && week >= WEEKLY_CUP_XP_START
}

/** Total, not an additional placement bonus. Exact same tiers as Racer Cards. */
export function weeklyCupXpTotal(rank: number, entrants: number): number {
  if (!Number.isSafeInteger(rank) || !Number.isSafeInteger(entrants) || rank < 1 || rank > entrants)
    throw new Error('Invalid Cup placement.')
  return WEEKLY_CUP_XP[racerCardRarity(rank, entrants)]
}
