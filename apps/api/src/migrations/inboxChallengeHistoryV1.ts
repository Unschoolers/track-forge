import { HttpError } from '../http.js'
import { digest } from '../trackBackup.js'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../cosmosErrors.js'
import { metadata, type SyncDocument } from '../personalSyncStore.js'
import { recoverInboxRetirementArchive, verifiedContent, type RetirementStore } from './inboxChallengeTracksV1.js'

export interface ArchivedHistoryDuplicate { readonly key: string; readonly hash: string; readonly id: string; readonly etag: string }

async function readLegacy(store: RetirementStore, id: string): Promise<SyncDocument | undefined> {
  try { return (await withCosmosRetry(() => store.container.item(id, store.partition).read<SyncDocument>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

/** Only a byte-identical historical row is eligible for physical deletion.
 * Other snapshots may contain unique received replays or race revisions. */
export async function previewArchivedHistoryDuplicate(store: RetirementStore, key: string, hash: string): Promise<ArchivedHistoryDuplicate | undefined> {
  const id = digest(JSON.stringify(['track', key, hash]))
  const row = await readLegacy(store, id)
  if (!row) return undefined
  metadata(row, store.userId, 'track')
  if (row.id !== id || row.key !== key || row.hash !== hash || row.schemaVersion !== undefined ||
      row.retirement || !row._etag) throw new Error('Invalid historical duplicate.')
  verifiedContent(row, store.maximum)
  return { key, hash, id, etag: row._etag }
}

/** A durable verified archive and tombstone must already exist. Never delete
 * unknown historical versions or use unconditional batch deletion. */
export async function deleteArchivedHistoryDuplicate(store: RetirementStore, approved: ArchivedHistoryDuplicate): Promise<boolean> {
  const archive = await recoverInboxRetirementArchive(store, approved.key)
  if (archive.hash !== approved.hash) throw new HttpError(409, 'Archived history changed; source retained.')
  const current = await previewArchivedHistoryDuplicate(store, approved.key, approved.hash)
  if (!current) return false
  if (current.id !== approved.id || current.etag !== approved.etag) throw new HttpError(409, 'Historical snapshot changed; source retained.')
  const row = await readLegacy(store, current.id)
  if (!row || row._etag !== approved.etag || verifiedContent(row, store.maximum) !== archive.content) {
    throw new HttpError(409, 'Historical payload changed; source retained.')
  }
  try {
    await withCosmosRetry(() => store.container.item(current.id, store.partition).delete({ accessCondition: { type: 'IfMatch', condition: approved.etag } }))
  } catch (error) {
    if (isNotFoundError(error)) return false
    if (isPreconditionFailedError(error)) throw new HttpError(409, 'Historical snapshot changed; source retained.')
    throw error
  }
  if (await readLegacy(store, current.id)) throw new Error('Historical duplicate still exists after deletion.')
  return true
}
