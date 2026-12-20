import type { RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import type { VehicleSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { cupRewardGrants } from './cupGrantProvenance.js'
import { seasonRewardGrants } from './seasonGrantProvenance.js'
import type { PlayerProgress } from './progress.js'

/** Project only newly accepted authoritative grants, never changes to selection or wallet.
 * The calling repository commits these rows in the same owner batch as progress.
 */
export function progressionRewardGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number, cupSkinId?: VehicleSkinId): RewardGrant[] {
  const season = before.forgePass !== after.forgePass ? seasonRewardGrants(before, after, grantedAt) : []
  if (before.racerCards === after.racerCards && before.weeklyCupXp === after.weeklyCupXp) return season
  return [...season, ...cupRewardGrants(before, after, grantedAt, cupSkinId)]
}
