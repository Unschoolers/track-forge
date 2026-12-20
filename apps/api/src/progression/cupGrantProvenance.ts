import { awardOutfit, type RacerCardAward } from '../../../../src/domain/progression/racerCards.js'
import { SEASON_CHAMPIONSHIP } from '../../../../src/domain/progression/winterEdition.js'
import type { VehicleSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { createRewardGrant, type RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import type { PlayerProgress } from './progress.js'

function seasonForCup(week: number, runId?: string): { seasonId?: string } {
  if (runId !== undefined) return { seasonId: SEASON_CHAMPIONSHIP.id }
  return SEASON_CHAMPIONSHIP.weeks.some(candidate => candidate === week)
    ? { seasonId: SEASON_CHAMPIONSHIP.id } : {}
}

function scope(runId?: string) {
  return runId === undefined ? { isTest: false as const } : { isTest: true as const, testRunId: runId }
}

function cardGrant(userId: string, award: RacerCardAward, grantedAt: number, extraSkinId?: VehicleSkinId, runId?: string): RewardGrant {
  return createRewardGrant({
    userId, sourceType: 'cup', sourceId: `cup:${award.week}:card`, ...seasonForCup(award.week, runId), grantedAt, ...scope(runId),
    items: [
      { rewardId: awardOutfit(award), kind: 'card', quantity: 1 },
      ...(extraSkinId ? [{ rewardId: extraSkinId, kind: 'skin' as const, quantity: 1 }] : []),
    ],
  })
}

function xpGrant(userId: string, week: number, reward: { quantity: number; settled: boolean }, grantedAt: number, runId?: string): RewardGrant {
  const phase = reward.settled ? 'settled' : 'completion'
  return createRewardGrant({
    userId, sourceType: 'cup', sourceId: `cup:${week}:xp:${phase}`, ...seasonForCup(week, runId), grantedAt, ...scope(runId),
    items: [{ rewardId: 'career:xp', kind: 'xp', quantity: reward.quantity }],
  })
}

/** Derive receipts only from newly committed Cup evidence in the same progress update.
 * A card's outfit also identifies its associated avatar. An explicitly awarded skin
 * remains an earned reward even when a prior gift already conferred ownership.
 */
export function cupRewardGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number, extraSkinId?: VehicleSkinId, runId?: string): RewardGrant[] {
  if (before.userId !== after.userId) throw new Error('Cup reward owner changed.')
  const priorWeeks = new Set((before.racerCards ?? []).map(award => award.week))
  const newCards = (after.racerCards ?? []).filter(award => !priorWeeks.has(award.week))
  // A single settlement supplies the optional skin. Do not attribute it ambiguously.
  const grants = newCards.map(award => cardGrant(after.userId, award, grantedAt, newCards.length === 1 ? extraSkinId : undefined, runId))
  for (const [key, receipt] of Object.entries(after.weeklyCupXp ?? {})) {
    const previous = before.weeklyCupXp?.[key]
    const quantity = receipt.xp - (previous?.xp ?? 0)
    if (previous?.settled || quantity <= 0) continue
    grants.push(xpGrant(after.userId, Number(key), { quantity, settled: receipt.settled }, grantedAt, runId))
  }
  return grants
}
