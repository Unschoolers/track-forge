import { GAME_NAME } from '../../../../src/domain/gameBrand.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { weeklyCup, type ResolveWeeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { CUP_SNAPSHOT_VERSION, isVerifiedCup, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cupSnapshotRevision } from './historicalCupManifest.js'
import { readCupManifest, lockCupForResult } from './weeklyCupManifestStore.js'
import { requireLegacyCupCompetition, usesCupPartition } from './cupStorageLocation.js'
import { HttpError } from '../http/http.js'

/** Only genuinely missing manifests may fall back during the legacy rollout.
 * A storage failure or invalid stored snapshot is never a bundled fallback. */
export async function resolveCupConfiguration(config: ApiConfig, week: number): Promise<WeeklyCupConfiguration> {
  const manifest = await readCupManifest(config, week)
  if (usesCupPartition(week) && (!manifest || !isVerifiedCup(manifest.snapshot)))
    throw new HttpError(HTTP_STATUS.conflict, 'This Cup is awaiting the dedicated storage cutover.')
  if (manifest) {
    const bundled = manifest.racerReward === undefined && manifest.rewardOverride === undefined && manifest.admission === 'closed' && manifest.revision === cupSnapshotRevision(weeklyCup(week))
    return { schemaVersion: CUP_SNAPSHOT_VERSION, revision: manifest.revision,
      source: bundled ? 'bundled' : 'published', snapshot: manifest.snapshot,
      ...(manifest.racerReward ? { racerReward: manifest.racerReward } : {}),
      ...(manifest.displayTitle === undefined ? {} : { displayTitle: manifest.displayTitle }),
      ...(manifest.rewardOverride === undefined ? {} : { rewardOverride: manifest.rewardOverride }) }
  }
  const snapshot = weeklyCup(week)
  return { schemaVersion: CUP_SNAPSHOT_VERSION, revision: cupSnapshotRevision(snapshot), source: 'bundled', snapshot }
}

/** A request resolves its week exactly once. A different week is a caller error,
 * not an opportunity to accidentally validate against the bundled calendar. */
export function cupConfigurationResolver(configuration: WeeklyCupConfiguration | undefined): ResolveWeeklyCup {
  return week => {
    if (!configuration || configuration.snapshot.week !== week) throw new Error('Unexpected Cup resolution week.')
    return configuration.snapshot
  }
}

export function requireLegacyCupPublication(configuration: WeeklyCupConfiguration | undefined): void {
  if (isVerifiedCup(configuration?.snapshot))
    throw new HttpError(HTTP_STATUS.upgradeRequired, 'This Cup requires server-verified race proofs.')
  if (configuration) requireLegacyCupCompetition(configuration.snapshot.week)
}

export async function admitConfiguredCupResult(config: ApiConfig, configuration: WeeklyCupConfiguration, revision: unknown, now: number): Promise<void> {
  requireLegacyCupPublication(configuration)
  // The caller holds the week score writer. Do not trust an earlier bundled
  // fallback if the immutable verified selection has since become visible.
  const current = await readCupManifest(config, configuration.snapshot.week, 'current')
  if (isVerifiedCup(current?.snapshot))
    throw new HttpError(HTTP_STATUS.upgradeRequired, 'This Cup requires server-verified race proofs.')
  if (current && current.revision !== configuration.revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup revision changed. Refresh the Cup.')
  if (configuration.source === 'published' && !current)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup manifest unavailable. Refresh the Cup.')
  if (revision !== undefined && revision !== configuration.revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup revision changed. Refresh the Cup.')
  if (configuration.source === 'published') {
    if (revision !== configuration.revision) throw new HttpError(HTTP_STATUS.upgradeRequired, `Update ${GAME_NAME} to submit this Cup revision.`)
    await lockCupForResult(config, configuration.snapshot.week, configuration.revision, now)
  }
}
