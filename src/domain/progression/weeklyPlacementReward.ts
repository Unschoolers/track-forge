import type { RacerRef } from '../contentStudio/racers.js'
import { weeklyCup, type WeeklyCupSnapshot } from '../race/cupLeaderboard.js'
import { awardOutfit, racerCardRarity, type RacerCardAward } from './racerCards.js'
import type { VehicleSkinId } from './vehicleSkins.js'

export interface WeeklyPlacementReward {
  readonly award: RacerCardAward
  readonly cardOutfitId: string
  readonly skinId: VehicleSkinId | undefined
}

/** Pure, shared settlement decision. Only the verified API applies the grant. */
export function weeklyPlacementReward(week: number, rank: number, entrants: number): WeeklyPlacementReward {
  return placementRewardForCup(weeklyCup(week), rank, entrants)
}

export function placementRewardForCup(cup: WeeklyCupSnapshot, rank: number, entrants: number, racerReward?: RacerRef): WeeklyPlacementReward {
  if (!Number.isSafeInteger(rank) || !Number.isSafeInteger(entrants) || rank < 1 || rank > entrants) throw new Error('Invalid Cup placement.')
  const award: RacerCardAward = { car: cup.car, week: cup.week, rank, entrants, revealed: false, ...(racerReward ? { racerReward } : {}) }
  const skinId = racerCardRarity(rank, entrants) === 'Legendary' && cup.extraReward && rank <= cup.extraReward.topRank ? cup.extraReward.skinId : undefined
  return { award, cardOutfitId: awardOutfit(award), skinId }
}
