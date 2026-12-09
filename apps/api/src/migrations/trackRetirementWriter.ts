import { PatchOperationType, type OperationInput } from '@azure/cosmos'
import { currentSyncDocument, currentId, type SyncStore } from '../personalSyncStore.js'
import { archiveId, recoverInboxRetirementArchive, verifiedContent } from '../inboxRetirementArchive.js'
import { ensureDocumentFits } from '../compressedContent.js'
import { digest } from '../trackBackup.js'
import { verifyPrivateTrackRetirement, type InboxRetirementProof } from '../publicationValidation.js'
import { withCosmosRetry } from '../cosmosErrors.js'
import { HttpError } from '../http.js'
import { readVerifiedSyncRow } from './trackLibraryScan.js'

export interface TrackRetirement {
  readonly sourceKey: string; readonly sourceHash: string; readonly targetKey: string; readonly targetHash: string
  readonly proof: InboxRetirementProof
}

async function latestSnapshot(store: SyncStore, key: string) {
  const info = await store.readCurrent(key) ?? await store.latestLegacy(key)
  return info ? (await readVerifiedSyncRow(store, info)).snapshot : undefined
}

/** The same partition transaction archives exact bytes and fences the old ID.
 * A legacy destination is promoted in this transaction, without changing its content. */
export async function commitTrackRetirement(store: SyncStore, request: TrackRetirement) {
  const [source, target] = await Promise.all([latestSnapshot(store, request.sourceKey), latestSnapshot(store, request.targetKey)])
  if (!source || !target || source.retirement || target.retirement || source.hash !== request.sourceHash ||
      target.hash !== request.targetHash || !source._etag || !target._etag) throw new HttpError(409, 'Private snapshots changed; synchronize before migration.')
  const proof = await verifyPrivateTrackRetirement(verifiedContent(source, store.maximum), verifiedContent(target, store.maximum),
    store.userId, source.key, target.key)
  if (!proof || JSON.stringify(proof) !== JSON.stringify(request.proof)) throw new HttpError(409, 'Tracks are not proven duplicates.')
  const archive = { id: archiveId(source.key, source.hash), trackId: store.partition, userId: store.userId,
    kind: 'personal-sync-migration-backup', key: source.key, hash: source.hash, payload: { ...source.payload },
    canonicalId: target.key, createdAt: Date.now() }
  const content = JSON.stringify({ retiredTo: target.key, sourceHash: source.hash })
  const retiredDocument = currentSyncDocument(store, source.key, content, digest(content), source)
  const tombstone = { ...retiredDocument,
    retirement: { ...proof, ghostKeys: { ...proof.ghostKeys } }, retiredSourceHash: source.hash,
    payload: { ...retiredDocument.payload } }
  ensureDocumentFits(archive)
  ensureDocumentFits(tombstone)
  const operations: OperationInput[] = [
    target.schemaVersion === 2
      ? { operationType: 'Patch', id: target.id, ifMatch: target._etag, resourceBody: { operations: [{ op: PatchOperationType.set, path: '/hash', value: target.hash }] } }
      : { operationType: 'Create', resourceBody: { ...currentSyncDocument(store, target.key, verifiedContent(target, store.maximum), target.hash, target), payload: { ...target.payload } } },
    { operationType: 'Create', resourceBody: archive },
    source.schemaVersion === 2
      ? { operationType: 'Replace', id: currentId('track', source.key), ifMatch: source._etag, resourceBody: tombstone }
      : { operationType: 'Create', resourceBody: tombstone },
  ]
  const result = await withCosmosRetry(() => store.container.items.batch(operations, store.partition))
  if (result.result?.length !== operations.length || !result.result.every(item => item.statusCode >= 200 && item.statusCode < 300)) {
    throw new HttpError(409, 'Private migration changed; retry synchronization.')
  }
  const saved = await recoverInboxRetirementArchive({ ...store, latest: store.readCurrent }, source.key)
  if (saved.hash !== source.hash || saved.retirement.canonicalId !== target.key) throw new Error('Retirement archive verification failed.')
}
