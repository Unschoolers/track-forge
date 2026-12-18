import type { RacerRef } from '../../../../src/domain/contentStudio/racers.js'
import { isWeeklyCupId, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { digest } from '../tracks/trackBackup.js'
import type { CupReward } from '../../../../src/domain/race/weeklyEvents.js'
import { cupSnapshotRevisionPayload, type CupSnapshot } from '../../../../src/domain/race/weeklyCupConfiguration.js'

export const cupWeekPartition = (week: number) => `weekly-cup:${week}`

export interface HistoricalCupManifest {
  readonly id: 'manifest'
  readonly userId: string
  readonly kind: 'weekly-cup-manifest'
  readonly schemaVersion: 1
  readonly revision: string
  readonly admission: 'closed'
  readonly snapshot: CupSnapshot
  readonly displayTitle?: string
  readonly rewardOverride?: CupReward | null
  readonly racerReward?: RacerRef
  readonly ttl: -1
}

export function cupSnapshotRevision(cup: CupSnapshot): string {
  return digest(cupSnapshotRevisionPayload(cup))
}

/** Construct the historical bundled manifest shape for parity and compatibility tests. */
export function historicalCupManifest(week: number): HistoricalCupManifest {
  if (!isWeeklyCupId(week)) throw new Error('Invalid historical Cup week.')
  const snapshot = weeklyCup(week)
  return { id: 'manifest', userId: cupWeekPartition(week), kind: 'weekly-cup-manifest', schemaVersion: 1,
    revision: cupSnapshotRevision(snapshot), admission: 'closed', snapshot, ttl: -1 }
}
