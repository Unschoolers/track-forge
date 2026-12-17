import { isWeeklyCupId, WEEKLY_CUP_START, weeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { FIRST_PARTITIONED_CUP_WEEK } from './cupStorageLocation.js'
import { archiveClosedLegacyCup, readCupManifest } from './weeklyCupManifestStore.js'

// Bound work and fail visibly if cutover is delayed exceptionally long. Stop at
// the first managed event: its selected manifest is already immutable history.
const MAX_LEGACY_WEEKS = 52

/** Close the gap between the retired migration and the first managed event. */
export async function archiveLegacyCupClosure(config: ApiConfig, now: number): Promise<void> {
  const current = weeklyCupId(now)
  if (!isWeeklyCupId(current)) return
  for (let week = WEEKLY_CUP_START; week < Math.min(current, FIRST_PARTITIONED_CUP_WEEK); week += 7) {
    if ((week - WEEKLY_CUP_START) / 7 >= MAX_LEGACY_WEEKS)
      throw new Error('Legacy Cup closure exceeded its bounded scan; review history before continuing.')
    const manifest = await readCupManifest(config, week) ?? await archiveClosedLegacyCup(config, week, now)
    if (manifest.admission !== 'closed') return
  }
}
