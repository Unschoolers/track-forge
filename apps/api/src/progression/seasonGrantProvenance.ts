import { FORGE_PASS, FORGE_REWARD_SLOTS, forgeLevel, type ForgeReward } from '../../../../src/domain/progression/forgePass.js'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { SLEIGH_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { createRewardGrant, type RewardGrant, type RewardGrantItem } from '../../../../src/domain/progression/rewardGrant.js'
import type { PlayerProgress } from './progress.js'

function slotItem(reward: ForgeReward, sourceId: string): RewardGrantItem {
  switch (reward.kind) {
    case 'card':
      // The canonical card outfit also unlocks its portrait as one entitlement.
      return { kind: 'card', rewardId: winterCardOutfit(reward.car, reward.rarity), quantity: 1 }
    case 'reaction':
      return { kind: 'reaction', rewardId: reward.id, quantity: 1 }
    case 'sleigh':
      return { kind: 'skin', rewardId: SLEIGH_SKIN_ID, quantity: 1 }
    case 'spin':
      // A right to spin is earned here. The resulting paint is recorded on redemption.
      return { kind: 'spin-right', rewardId: sourceId, quantity: 1 }
  }
}

/** Derive grants only from newly enrolled or newly earned slots in the current season.
 * Call with the committed transition's server timestamp; existing slots are never backfilled.
 */
export function seasonRewardGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number, testRunId?: string): RewardGrant[] {
  if (before.userId !== after.userId) throw new Error('Cannot compare different players.')
  const pass = after.forgePass
  const previous = before.forgePass
  if (!pass || pass.seasonId !== FORGE_PASS.id || (previous && previous.seasonId !== pass.seasonId)) return []
  const previousLevel = previous ? forgeLevel(previous) : -1
  const level = forgeLevel(pass)
  if (level < previousLevel) return []
  return FORGE_REWARD_SLOTS.flatMap(({ day, lane, reward }) => {
    if (!reward || day <= previousLevel || day > level) return []
    const sourceId = `forge-slot:${pass.seasonId}:${day}:${lane}`
    return [createRewardGrant({
      userId: after.userId, sourceType: 'season-pass', sourceId, seasonId: pass.seasonId,
      grantedAt, isTest: testRunId !== undefined, ...(testRunId === undefined ? {} : { testRunId }), items: [slotItem(reward, sourceId)],
    })]
  })
}
