import { createRewardGrant, type RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import type { VehicleSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { cupRewardGrants } from './cupGrantProvenance.js'
import { seasonRewardGrants } from './seasonGrantProvenance.js'
import type { PlayerProgress } from './progress.js'

function configuredEventGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number): RewardGrant[] {
  if (before.seasonalProgress === after.seasonalProgress) return []
  const completed = new Set((before.seasonalProgress ?? []).filter(event => event.completed).map(event => event.id))
  return (after.seasonalProgress ?? []).flatMap(event => {
    if (!event.completed || !event.rewardOutfitId || completed.has(event.id)) return []
    return [createRewardGrant({
      userId: after.userId, sourceType: 'live-event', sourceId: `seasonal-quest:${event.id}`,
      grantedAt, isTest: false, items: [{ rewardId: event.rewardOutfitId, kind: 'outfit', quantity: 1 }],
    })]
  })
}

function backgroundGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number): RewardGrant[] {
  const previous = new Set((before.backgroundAwards ?? []).map(award => award.seasonId))
  return (after.backgroundAwards ?? []).filter(award => !previous.has(award.seasonId)).map(award =>
    createRewardGrant({
      userId: after.userId, sourceType: 'season-pass', sourceId: `season-background:${award.seasonId}`,
      seasonId: award.seasonId, grantedAt, isTest: false,
      items: [{ rewardId: award.seasonId, kind: 'background', quantity: 1 }],
    }))
}

/** Project only newly accepted authoritative grants, never changes to selection or wallet.
 * The calling repository commits these rows in the same owner batch as progress.
 */
export function progressionRewardGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number, cupSkinId?: VehicleSkinId): RewardGrant[] {
  const season = before.forgePass !== after.forgePass || before.seasonPasses !== after.seasonPasses ? seasonRewardGrants(before, after, grantedAt) : []
  const events = [...configuredEventGrants(before, after, grantedAt), ...backgroundGrants(before, after, grantedAt)]
  if (before.racerCards === after.racerCards && before.weeklyCupXp === after.weeklyCupXp) return [...season, ...events]
  return [...season, ...events, ...cupRewardGrants(before, after, grantedAt, cupSkinId)]
}
