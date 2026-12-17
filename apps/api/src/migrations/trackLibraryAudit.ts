import type { DatabaseMigration, MigrationPlan } from './migrationContract.js'
import { getConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { createSyncStore } from '../tracks/personalSyncStore.js'
import { resolvePrivateRetirements, type PrivateTrackInspection } from '../tracks/publicationValidation.js'
import { discoverNextMigrationAccount, requireActiveAccount } from './migrationAccounts.js'
import { HttpError } from '../http/http.js'
import { scanTrackLibrary } from './trackLibraryScan.js'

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
      return { next: owner, operations: 0, outcome: 'skipped', counts: { skippedAccounts: 1 }, payload: null, diagnostics: { reason: 'accountUnavailable' } }
    }
    phase('scan-private-tracks')
    const { latest, active, retired, inspected, physicalTrackRows } = await scanTrackLibrary(createSyncStore(tracks, owner, 'track'))
    const aliases = await resolvePrivateRetirements(Object.fromEntries(retired.map(row => [row.key, row.retirement])))
    return { next: owner, operations: 0, outcome: 'observed', payload: null, diagnostics: { reason: 'readOnlyAudit' }, counts: {
      accounts: 1, physicalTrackRows, activeTracks: active.length, retiredTrackIds: retired.length,
      missingRetirementTargets: Object.values(aliases).filter(proof => !latest.has(proof.canonicalId) || latest.get(proof.canonicalId)?.retirement).length,
      invalidTracks: active.length - inspected.length, ...summarizeTrackLibrary(inspected),
    } }
  },
  async apply() { throw new HttpError(405, 'Track library audit is read-only.') },
}
