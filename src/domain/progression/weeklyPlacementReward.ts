import { weeklyCup } from '../race/cupLeaderboard.js'
import { awardOutfit, type RacerCardAward } from './racerCards.js'
import { qualifiesForPodiumAvatar } from './outfits.js'

/** Pure, shared settlement decision. Only the verified API applies the grant. */
export function weeklyPlacementReward(week: number, rank: number, entrants: number) {
  if (!Number.isSafeInteger(rank) || !Number.isSafeInteger(entrants) || rank < 1 || rank > entrants) throw new Error('Invalid Cup placement.')
  const cup = weeklyCup(week)
  const award: RacerCardAward = { car: cup.car, week, rank, entrants, revealed: false }
  const podiumOutfitId = qualifiesForPodiumAvatar(rank) ? cup.podiumReward : undefined
  const skinId = podiumOutfitId && cup.extraReward && rank <= cup.extraReward.topRank ? cup.extraReward.skinId : undefined
  return { award, cardOutfitId: awardOutfit(award), podiumOutfitId, skinId }
}
