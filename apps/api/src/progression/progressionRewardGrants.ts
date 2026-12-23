import { createRewardGrant, type RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { seasonBackgroundDefinition, type SeasonBackgroundAward } from '../../../../src/domain/progression/seasonBackground.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { isIncorrectWinterWelcome } from './seasonBackgroundOwnership.js'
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

function backgroundSourceId(award: SeasonBackgroundAward): string {
  // An earlier incorrect Winter poster has a historical receipt keyed only by artwork ID.
  // A later genuine uploaded reward can use the same poster without colliding with that receipt.
  return award.seasonId !== winterSeason.id && typeof award.artwork === 'object'
    ? `season-background:${award.seasonId}:${award.id}` : `season-background:${award.id}`
}

function newBackgroundGrant(award: SeasonBackgroundAward, previous: ReadonlyMap<string, SeasonBackgroundAward>, correcting: boolean): boolean {
  const existing = previous.get(award.id)
  if (existing) return isIncorrectWinterWelcome(existing) && !isIncorrectWinterWelcome(award)
  return !correcting || award.id !== seasonBackgroundDefinition(winterSeason).id
}

function backgroundGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number): RewardGrant[] {
  const previous = new Map((before.backgroundAwards ?? []).map(award => [award.id, award]))
  const correcting = (before.backgroundAwards ?? []).some(isIncorrectWinterWelcome)
  return (after.backgroundAwards ?? []).filter(award => newBackgroundGrant(award, previous, correcting)).map(award =>
    createRewardGrant({
      userId: after.userId, sourceType: 'season-pass', sourceId: backgroundSourceId(award),
      seasonId: award.seasonId, grantedAt, isTest: false,
      items: [{ rewardId: award.id, kind: 'background', quantity: 1 }],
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
