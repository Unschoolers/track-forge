import type { OperationInput } from '@azure/cosmos'
import { PatchOperationType } from '@azure/cosmos'
import { HttpError } from '../http.js'
import { digest, isDigest } from '../trackBackup.js'
import { ensureDocumentFits } from '../compressedContent.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../cosmosErrors.js'
import { verifyInboxRetirement } from '../publicationValidation.js'
import { archiveId, recoverInboxRetirementArchive, verifiedContent, type RetirementArchive, type RetirementSnapshot, type RetirementStore } from './inboxChallengeTracksV1.js'

interface CleanupRequest { readonly key: string; readonly after?: string }
export function parseHistoryCleanupRequest(body: Record<string, unknown>): CleanupRequest {
  if (typeof body.key !== 'string' || !body.key || body.key.length > 512 ||
      (body.after !== undefined && !isDigest(body.after))) throw new HttpError(400, 'Invalid history cleanup request.')
  return { key: body.key, ...(typeof body.after === 'string' ? { after: body.after } : {}) }
}

async function readRow<T extends object>(store: RetirementStore, id: string): Promise<T | undefined> {
  try { return (await withCosmosRetry(() => store.container.item(id, store.partition).read<T>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

/** Metadata-only, bounded single-account/key scan. Never query records or ghosts. */
async function listHistory(store: RetirementStore, request: CleanupRequest): Promise<readonly { id: string }[]> {
  const page = await store.container.items.query<{ id: string }>({
    query: 'SELECT TOP 6 c.id FROM c WHERE c.kind = @kind AND c.userId = @user AND c.key = @key AND NOT IS_DEFINED(c.schemaVersion)' +
      (request.after ? ' AND c.id > @after' : '') + ' ORDER BY c.id ASC',
    parameters: [{ name: '@kind', value: 'personal-sync' }, { name: '@user', value: store.userId },
      { name: '@key', value: request.key }, ...(request.after ? [{ name: '@after', value: request.after }] : [])],
  }, { partitionKey: store.partition, maxItemCount: 6 }).fetchAll()
  return page.resources
}

function validLegacy(row: RetirementSnapshot, store: RetirementStore, key: string, id: string): boolean {
  return row.id === id && row.key === key && row.userId === store.userId && row.kind === 'personal-sync' &&
    row.schemaVersion === undefined && !row.retirement && !!row._etag && isDigest(row.hash) &&
    row.id === digest(JSON.stringify(['track', key, row.hash]))
}

async function archiveAndDelete(store: RetirementStore, row: RetirementSnapshot, fence: RetirementSnapshot, target: RetirementSnapshot): Promise<void> {
  const id = archiveId(row.key, row.hash)
  const existing = await readRow<RetirementArchive>(store, id)
  const archive = { id, trackId: store.partition, userId: store.userId, kind: 'personal-sync-migration-backup',
    key: row.key, hash: row.hash, canonicalId: target.key, payload: { ...row.payload }, createdAt: Date.now() }
  if (existing && (existing.id !== id || existing.userId !== store.userId || existing.trackId !== store.partition ||
      existing.key !== row.key || existing.kind !== archive.kind || existing.hash !== row.hash ||
      existing.canonicalId !== target.key || verifiedContent(existing, store.maximum) !== verifiedContent(row, store.maximum))) {
    throw new Error('Existing retirement archive does not match history.')
  }
  ensureDocumentFits(archive)
  const operations: OperationInput[] = [
    { operationType: 'Patch', id: fence.id, ifMatch: fence._etag!, resourceBody: { operations: [{ op: PatchOperationType.set, path: '/hash', value: fence.hash }] } },
    { operationType: 'Patch', id: target.id, ifMatch: target._etag!, resourceBody: { operations: [{ op: PatchOperationType.set, path: '/hash', value: target.hash }] } },
    ...(existing ? [] : [{ operationType: 'Create' as const, resourceBody: archive }]),
  ]
  try {
    const result = await withCosmosRetry(() => store.container.items.batch(operations, store.partition))
    if (result.result?.length !== operations.length || !result.result.every(item => item.statusCode >= 200 && item.statusCode < 300)) {
      throw new HttpError(409, 'Private history changed; retry cleanup.')
    }
    // Batch DeleteOperationInput does not support ifMatch in the SDK.
    // The archive is durable before the individually conditional deletion.
    await withCosmosRetry(() => store.container.item(row.id, store.partition).delete({ accessCondition: { type: 'IfMatch', condition: row._etag! } }))
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)) throw new HttpError(409, 'Private history changed; retry cleanup.')
    throw error
  }
}

/** Archive and physically remove at most five verified historical track rows.
 * Any unknown revision remains untouched. Latest archive verification is required
 * before the first deletion, and deletion is conditional on the source ETag after archival. */
export async function cleanInboxRetirementHistory(store: RetirementStore, request: CleanupRequest) {
  const archive = await recoverInboxRetirementArchive(store, request.key)
  const candidates = await listHistory(store, request)
  let removed = 0
  let retained = 0
  for (const candidate of candidates.slice(0, 5)) {
    const fence = await store.latest(request.key)
    const target = await store.latest(archive.retirement.canonicalId)
    if (!fence?.retirement || fence.retiredSourceHash !== archive.hash || fence.retirement.canonicalId !== archive.retirement.canonicalId ||
        !fence._etag || !target || target.retirement || !target._etag || target.userId !== store.userId) {
      throw new HttpError(409, 'Retirement destination changed; history retained.')
    }
    const row = await readRow<RetirementSnapshot>(store, candidate.id)
    if (!row) continue
    if (!validLegacy(row, store, request.key, candidate.id)) throw new Error('Invalid legacy private track history.')
    const proof = await verifyInboxRetirement(verifiedContent(row, store.maximum), verifiedContent(target, store.maximum), store.userId)
    if (!proof || proof.fingerprint !== archive.retirement.fingerprint || proof.layoutHash !== archive.retirement.layoutHash ||
        proof.canonicalId !== target.key) { retained++; continue }
    await archiveAndDelete(store, row, fence, target)
    removed++
  }
  return { removed, retained, ...(candidates.length > 5 ? { cursor: candidates[4]!.id } : {}) }
}
