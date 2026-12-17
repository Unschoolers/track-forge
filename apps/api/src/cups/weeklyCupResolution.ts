import { HTTP_STATUS } from '../http/httpStatus.js'
import { weeklyCup, type ResolveWeeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { CUP_SNAPSHOT_VERSION, isVerifiedCup, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cupSnapshotRevision } from './historicalCupManifest.js'
import { readCupManifest, lockCupForResult } from './weeklyCupManifestStore.js'
import { HttpError } from '../http/http.js'

/** Only genuinely missing manifests may fall back during the legacy rollout.
 * A storage failure or invalid stored snapshot is never a bundled fallback. */
export async function resolveCupConfiguration(config: ApiConfig, week: number): Promise<WeeklyCupConfiguration> {
  const manifest = await readCupManifest(config, week)
  if (manifest) {
    const bundled = manifest.admission === 'closed' && manifest.revision === cupSnapshotRevision(weeklyCup(week))
    return { schemaVersion: CUP_SNAPSHOT_VERSION, revision: manifest.revision,
      source: bundled ? 'bundled' : 'published', snapshot: manifest.snapshot,
      ...(manifest.displayTitle === undefined ? {} : { displayTitle: manifest.displayTitle }) }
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
}

export async function admitConfiguredCupResult(config: ApiConfig, configuration: WeeklyCupConfiguration, revision: unknown, now: number): Promise<void> {
  requireLegacyCupPublication(configuration)
  if (revision !== undefined && revision !== configuration.revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup revision changed. Refresh the Cup.')
  if (configuration.source === 'published') {
    if (revision !== configuration.revision) throw new HttpError(HTTP_STATUS.upgradeRequired, 'Update Track Forge to submit this Cup revision.')
    await lockCupForResult(config, configuration.snapshot.week, configuration.revision, now)
  }
}
