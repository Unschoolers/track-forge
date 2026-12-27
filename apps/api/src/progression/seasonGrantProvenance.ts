import { forgeLevel, type ForgeProgress } from '../../../../src/domain/progression/forgePass.js'
import { seasonSlots, winterSeason, type ForgeReward, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { SLEIGH_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { createRewardGrant, type RewardGrant, type RewardGrantItem } from '../../../../src/domain/progression/rewardGrant.js'
import type { PlayerProgress } from './progress.js'

function slotItem(reward: Exclude<ForgeReward, { kind: 'background' }>, sourceId: string): RewardGrantItem {
  switch (reward.kind) {
    case 'card': return { kind: 'card', rewardId: winterCardOutfit(reward.car, reward.rarity), quantity: 1 }
    case 'reaction': return { kind: 'reaction', rewardId: reward.id, quantity: 1 }
    case 'sleigh': return { kind: 'skin', rewardId: SLEIGH_SKIN_ID, quantity: 1 }
    case 'spin': return { kind: 'spin-right', rewardId: sourceId, quantity: 1 }
  }
}

function grantsForSeason(previous: ForgeProgress | undefined, pass: ForgeProgress, season: SeasonDefinition,
  context: { userId: string; grantedAt: number; testRunId?: string; upgraded?: boolean }): RewardGrant[] {
  if (pass.seasonId !== season.id || (previous && previous.seasonId !== pass.seasonId)) return []
  const previousLevel = previous ? forgeLevel(previous) : -1
  const level = forgeLevel(pass)
  if (level < previousLevel) return []
  return seasonSlots(season).flatMap(({ day, lane, reward }) => {
    // Backgrounds use ownership-deduplicated receipts, including automatic welcomes.
    const catchUp = context.upgraded && day > 0 && lane === 'founder'
    if (!reward || reward.kind === 'background' || (!catchUp && day <= previousLevel) || day > level) return []
    const sourceId = `forge-slot:${pass.seasonId}:${day}:${lane}`
    return [createRewardGrant({
      userId: context.userId, sourceType: 'season-pass', sourceId, seasonId: pass.seasonId,
      grantedAt: context.grantedAt, isTest: context.testRunId !== undefined,
      ...(context.testRunId === undefined ? {} : { testRunId: context.testRunId }), items: [slotItem(reward, sourceId)],
    })]
  })
}

export function seasonRewardGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number, testRunId?: string): RewardGrant[] {
  if (before.userId !== after.userId) throw new Error('Cannot compare different players.')
  const context = { userId: after.userId, grantedAt, ...(testRunId === undefined ? {} : { testRunId }) }
  const winter = after.forgePass ? grantsForSeason(before.forgePass, after.forgePass, winterSeason, context) : []
  const seasons = (after.seasonPasses ?? []).flatMap(({ season, progress }) => {
    const previous = before.seasonPasses?.find(pass => pass.season.id === season.id)
    if (previous && previous.season.revision !== season.revision) throw new Error('Season revision changed.')
    return grantsForSeason(previous?.progress, progress, season, { ...context, upgraded: Boolean(previous && !previous.season.advanced && season.advanced) })
  })
  return [...winter, ...seasons]
}
