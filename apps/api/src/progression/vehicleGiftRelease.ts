import { isWeeklyCupId, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { type VehicleSkinId, VEHICLE_SKIN_FEATURES } from '../../../../src/domain/progression/vehicleSkins.js'
import type { SeasonalFeature } from '../../../../src/domain/progression/seasonalFeature.js'
import { readCupManifest } from '../cups/weeklyCupManifestStore.js'
import { closedCupCandidateWeek } from '../cups/cupEffectiveSchedule.js'
import { readCupLifecycle } from '../cups/cupLifecycleStore.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

function allowsGift(feature: SeasonalFeature<'vehicle-skin'>): boolean {
  return feature.gifting !== 'not-giftable'
}

/** Only selected, finished Cup history can release a skin; bundled art is not evidence. */
export async function requireVehicleGiftRelease(config: ApiConfig, skin: VehicleSkinId, week: number, now: number): Promise<string> {
  if (!isWeeklyCupId(week) || !allowsGift(VEHICLE_SKIN_FEATURES[skin]))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid vehicle gift release.')
  const manifest = await readCupManifest(config, week)
  if (!manifest || manifest.snapshot.extraReward?.skinId !== skin)
    throw new HttpError(HTTP_STATUS.conflict, 'No matching published Cup reward.')
  const lifecycle = await readCupLifecycle(config, week)
  const finalization = lifecycle?.state.finalization
  const frozen = finalization?.revision === manifest.revision && finalization.frozenTimes !== undefined &&
    finalization.endsAt + PODIUM_SETTLEMENT_GRACE_MS <= now
  const archivedLegacy = !isVerifiedCup(manifest.snapshot) && manifest.admission === 'closed' &&
    manifest.snapshot.endsAt + PODIUM_SETTLEMENT_GRACE_MS <= now && week <= await closedCupCandidateWeek(config, now)
  if (!frozen && !archivedLegacy) throw new HttpError(HTTP_STATUS.conflict, 'Vehicle reward is not released.')
  return manifest.revision
}
