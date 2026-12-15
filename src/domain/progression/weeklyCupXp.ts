import { isWeeklyCupId } from '../race/cupLeaderboard.js'
import { racerCardRarity, type RacerCardRarity } from './racerCards.js'

// December 14, 2026 nominal Cup identity; older settled Cups are not re-awarded.
export const WEEKLY_CUP_XP_START = 20801
export const WEEKLY_CUP_XP = {
  Common: 250,
  Rare: 500,
  'Super Rare': 750,
  Legendary: 1000,
} as const satisfies Record<RacerCardRarity, number>

export function weeklyCupXpEligible(week: number): boolean {
  return isWeeklyCupId(week) && week >= WEEKLY_CUP_XP_START
}

/** Total, not an additional placement bonus. Exact same tiers as Racer Cards. */
export function weeklyCupXpTotal(rank: number, entrants: number): number {
  if (!Number.isSafeInteger(rank) || !Number.isSafeInteger(entrants) || rank < 1 || rank > entrants)
    throw new Error('Invalid Cup placement.')
  return WEEKLY_CUP_XP[racerCardRarity(rank, entrants)]
}
