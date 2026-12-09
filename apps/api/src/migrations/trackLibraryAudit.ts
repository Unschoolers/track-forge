import type { DatabaseMigration, MigrationPlan } from './migrationContract.js'
import { getConfig } from '../config.js'
import { cosmosContainer } from '../cloudCosmos.js'
import { decodeContent } from '../compressedContent.js'
import { digest } from '../trackBackup.js'
import { createSyncStore, metadata, newer, projection, type SyncRow } from '../personalSyncStore.js'
import { inspectPrivateTrack, type PrivateTrackInspection } from '../publicationValidation.js'
import { discoverNextMigrationAccount, requireActiveAccount } from './migrationAccounts.js'
import { HttpError } from '../http.js'
import { withCosmosRetry } from '../cosmosErrors.js'

function groupBy(rows: readonly PrivateTrackInspection[], key: 'signedFingerprint' | 'layoutHash') {
  const groups = new Map<string, PrivateTrackInspection[]>()
  for (const row of rows) {
    const id = row[key]
    if (!id) continue
    const group = groups.get(id) ?? []
    group.push(row)
    groups.set(id, group)
  }
  return [...groups.values()]
}

export function summarizeTrackLibrary(rows: readonly PrivateTrackInspection[]) {
  const duplicates = groupBy(rows, 'signedFingerprint').filter(group => group.length > 1)
  return {
    importedTracks: rows.filter(row => row.imported).length,
    legacyInboxTracks: rows.filter(row => row.inbox === 'legacy').length,
    canonicalInboxTracks: rows.filter(row => row.inbox === 'canonical').length,
    numberedImports: rows.filter(row => row.numbered).length,
    unverifiedInboxTracks: rows.filter(row => row.inbox !== 'none' && !row.signedFingerprint).length,
    signedDuplicateGroups: duplicates.length,
    signedDuplicateExcessRows: duplicates.reduce((sum, group) => sum + group.length - 1, 0),
    unmarkedRowsInSignedDuplicateGroups: duplicates.flat().filter(row => row.inbox === 'none').length,
    possibleOwnedImportGroups: groupBy(rows, 'layoutHash').filter(group => group.some(row => row.imported) && group.some(row => !row.imported)).length,
  }
}

/** Temporary read-only diagnostic. Same latest-row policy as personal sync;
 * no track names, payloads or account identifiers are printed by the runner. */
export const trackLibraryAudit: DatabaseMigration = {
  async plan(after, phase): Promise<MigrationPlan | undefined> {
    phase('discover-account')
    const config = getConfig()
    const tracks = cosmosContainer(config, 'tracks')
    const owner = await discoverNextMigrationAccount(tracks, after)
    if (!owner) return undefined
    try { await requireActiveAccount(cosmosContainer(config, 'players'), owner) }
    catch (error) {
      if (!(error instanceof HttpError) || error.status !== 410) throw error
      return { next: owner, operations: 0, counts: { skippedAccounts: 1 }, payload: null }
    }
    phase('scan-private-tracks')
    const store = createSyncStore(tracks, owner, 'track')
    const page = await withCosmosRetry(() => tracks.items.query<SyncRow>({
      query: 'SELECT TOP 2001 ' + projection + store.filter, parameters: store.scope,
    }, { partitionKey: store.partition, maxItemCount: 100 }).fetchAll())
    if (page.resources.length > 2000) throw new Error('Account exceeds bounded migration scan; use a reviewed large-account migration.')
    const latest = new Map<string, SyncRow>()
    for (const row of page.resources) {
      metadata(row, owner, 'track')
      if (newer(row, latest.get(row.key))) latest.set(row.key, row)
    }
    phase('verify-signed-courses')
    const active = [...latest.values()].filter(row => !row.retirement)
    const retired = [...latest.values()].filter(row => row.retirement)
    const inspected: PrivateTrackInspection[] = []
    for (const row of active) {
      const snapshot = await store.read(row.id)
      if (!snapshot || snapshot.hash !== row.hash || snapshot.key !== row.key) throw new Error('Private migration snapshot changed.')
      const content = decodeContent(snapshot.payload, store.maximum)
      if (digest(content) !== row.hash) throw new Error('Corrupted private migration snapshot.')
      const result = await inspectPrivateTrack(content, row.key, owner)
      if (result) inspected.push(result)
    }
    return { next: owner, operations: 0, payload: null, counts: {
      accounts: 1, physicalTrackRows: page.resources.length, activeTracks: active.length, retiredTrackIds: retired.length,
      missingRetirementTargets: retired.filter(row => !latest.has(row.retirement!.canonicalId) || latest.get(row.retirement!.canonicalId)?.retirement).length,
      invalidTracks: active.length - inspected.length, ...summarizeTrackLibrary(inspected),
    } }
  },
  async apply() { throw new HttpError(405, 'Track library audit is read-only.') },
}
