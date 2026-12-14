import { isWeeklyCupId, weeklyCup } from '../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from './cosmosErrors.js'
import { digest } from './trackBackup.js'
import { cupSnapshotRevisionPayload, decodeCupSnapshot, type CupSnapshot } from '../../../src/domain/race/weeklyCupConfiguration.js'

export const cupWeekPartition = (week: number) => 'weekly-cup:' + week

export interface HistoricalCupManifest {
  readonly id: 'manifest'
  readonly userId: string
  readonly kind: 'weekly-cup-manifest'
  readonly schemaVersion: 1
  readonly revision: string
  readonly admission: 'closed'
  readonly snapshot: CupSnapshot
  readonly ttl: -1
}

export function cupSnapshotRevision(cup: CupSnapshot): string {
  return digest(cupSnapshotRevisionPayload(cup))
}

/** Freeze the bundled definition without touching existing leaderboard or award records. */
export function historicalCupManifest(week: number): HistoricalCupManifest {
  if (!isWeeklyCupId(week)) throw new Error('Invalid historical Cup week.')
  const snapshot = weeklyCup(week)
  return { id: 'manifest', userId: cupWeekPartition(week), kind: 'weekly-cup-manifest', schemaVersion: 1,
    revision: cupSnapshotRevision(snapshot), admission: 'closed', snapshot, ttl: -1 }
}

function matches(row: HistoricalCupManifest, expected: HistoricalCupManifest): boolean {
  const snapshot = decodeCupSnapshot(row.snapshot)
  return row.id === expected.id && row.userId === expected.userId && row.kind === expected.kind &&
    row.schemaVersion === expected.schemaVersion && row.admission === 'closed' && row.ttl === -1 &&
    row.revision === expected.revision && snapshot !== undefined && cupSnapshotRevision(snapshot) === expected.revision
}

/** A conflict is an operator-visible error, not permission to rewrite history. */
export async function hasHistoricalCup(config: ApiConfig, expected: HistoricalCupManifest): Promise<boolean> {
  let row: HistoricalCupManifest | undefined
  try {
    const item = cosmosContainer(config, 'inbox').item(expected.id, expected.userId)
    const response = await withCosmosRetry(() => item.read<HistoricalCupManifest>())
    if (response.statusCode === 404 && response.resource === undefined) return false
    row = response.resource
  } catch (error) {
    if (!isNotFoundError(error)) throw error
    return false
  }
  if (!row) throw new Error('Missing historical Cup manifest resource.')
  if (!matches(row, expected)) throw new Error('Historical Cup manifest conflicts with the bundled definition.')
  return true
}

export async function freezeHistoricalCup(config: ApiConfig, expected: HistoricalCupManifest): Promise<boolean> {
  let created = false
  try {
    await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.create(expected))
    created = true
  } catch (error) {
    if (!isConflictError(error)) throw error
  }
  if (!await hasHistoricalCup(config, expected)) throw new Error('Historical Cup manifest was not committed.')
  return created
}
