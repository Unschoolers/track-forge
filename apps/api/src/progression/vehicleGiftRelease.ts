import type { BundledVehicleSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { isWeeklyCupId, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { cupExtraReward, isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { VEHICLE_SKIN_FEATURES } from '../../../../src/domain/progression/vehicleSkins.js'
import type { CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import type { StoredManifest } from '../cups/cupManifestRecord.js'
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

/** Both natural finalization and committed early advance can freeze verified results. */
function frozenClosure(state: CupLifecycle | undefined, manifest: StoredManifest, now: number): boolean | undefined {
  const finalization = state?.finalization
  const committed = state?.committed
  const closed = committed?.plan.previous
  const identity = finalization ?? closed
  if (!identity) return undefined
  if (identity.week !== manifest.snapshot.week || identity.revision !== manifest.revision) return false
  if (closed && closed.revision !== manifest.revision) return false
  const frozenTimes = finalization ? finalization.frozenTimes : committed?.frozenTimes
  return frozenTimes !== undefined && identity.endsAt + PODIUM_SETTLEMENT_GRACE_MS <= now &&
    !state?.writers.some(writer => writer.week === identity.week && writer.purpose === 'score')
}

/** Only selected, finished Cup history can release cosmetics; bundled art is not evidence. */
export async function requireReleasedGiftCup(config: ApiConfig, week: number, now: number): Promise<StoredManifest> {
  if (!isWeeklyCupId(week)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift release week.')
  const manifest = await readCupManifest(config, week)
  if (!manifest) throw new HttpError(HTTP_STATUS.conflict, 'No matching published Cup reward.')
  const lifecycle = await readCupLifecycle(config, week)
  const frozen = frozenClosure(lifecycle?.state, manifest, now)
  const archivedLegacy = frozen === undefined && !isVerifiedCup(manifest.snapshot) && manifest.admission === 'closed' &&
    manifest.snapshot.endsAt + PODIUM_SETTLEMENT_GRACE_MS <= now && week <= await closedCupCandidateWeek(config, now)
  if (!frozen && !archivedLegacy) throw new HttpError(HTTP_STATUS.conflict, 'Cup reward is not released.')
  return manifest
}

export async function requireVehicleGiftRelease(config: ApiConfig, skin: BundledVehicleSkinId, week: number, now: number): Promise<string> {
  if (!allowsGift(VEHICLE_SKIN_FEATURES[skin])) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid vehicle gift release.')
  const manifest = await requireReleasedGiftCup(config, week, now)
  if (cupExtraReward(manifest)?.skinId !== skin) throw new HttpError(HTTP_STATUS.conflict, 'No matching published Cup reward.')
  return manifest.revision
}
