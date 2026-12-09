import type { Container, OperationInput } from '@azure/cosmos'
import { PatchOperationType } from '@azure/cosmos'
import { HttpError } from '../http.js'
import { digest, isDigest } from '../trackBackup.js'
import { decodeContent, encodeContent, ensureDocumentFits, type CompressedContent } from '../compressedContent.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../cosmosErrors.js'
import { verifyInboxRetirement, type InboxRetirementProof } from '../publicationValidation.js'

export interface RetirementRequest { readonly sourceKey: string; readonly targetKey: string; readonly sourceHash: string; readonly targetHash: string }
export interface RetirementSnapshot {
  readonly id: string; readonly key: string; readonly hash: string; readonly userId: string; readonly createdAt: number
  readonly kind: 'personal-sync'; readonly schemaVersion?: number; readonly sequence?: number; readonly _etag?: string
  readonly payload: CompressedContent
  readonly retirement?: InboxRetirementProof
}
interface Store {
  readonly container: Container
  readonly partition: string
  readonly userId: string
  readonly maximum: number
  readonly latest: (key: string) => Promise<RetirementSnapshot | null>
  readonly currentId: (key: string) => string
  readonly versionId: (key: string, hash: string, sequence: number) => string
}

export function parseRetirementRequest(body: Record<string, unknown>): RetirementRequest {
  const { sourceKey, targetKey, sourceHash, targetHash } = body
  if (typeof sourceKey !== 'string' || !sourceKey || sourceKey.length > 512 || typeof targetKey !== 'string' ||
      !targetKey || targetKey.length > 512 || targetKey === sourceKey || !isDigest(sourceHash) || !isDigest(targetHash)) {
    throw new HttpError(400, 'Invalid inbox retirement request.')
  }
  return { sourceKey, targetKey, sourceHash, targetHash }
}

function verifiedContent(row: RetirementSnapshot, maximum: number): string {
  const content = decodeContent(row.payload, maximum)
  if (digest(content) !== row.hash) throw new Error('Corrupted private migration snapshot.')
  return content
}

function archiveId(key: string, hash: string): string {
  return digest(JSON.stringify(['inbox-track-migration-backup-v1', key, hash]))
}

async function prepare(store: Store, request: RetirementRequest) {
  const [source, target] = await Promise.all([store.latest(request.sourceKey), store.latest(request.targetKey)])
  if (!source || !target || target.retirement || source.userId !== store.userId || target.userId !== store.userId ||
      target.hash !== request.targetHash || source.key !== request.sourceKey || target.key !== request.targetKey) {
    throw new HttpError(409, 'Private snapshots changed; synchronize before migration.')
  }
  if (source.retirement) {
    if (source.retirement.canonicalId !== target.key) throw new HttpError(409, 'Track already retired to another destination.')
    return { source, target, proof: source.retirement, alreadyRetired: true as const }
  }
  if (source.hash !== request.sourceHash || target.schemaVersion !== 2 || !target._etag || !source._etag) {
    throw new HttpError(409, 'Private snapshots changed; synchronize before migration.')
  }
  const proof = await verifyInboxRetirement(verifiedContent(source, store.maximum), verifiedContent(target, store.maximum), store.userId)
  if (!proof || proof.canonicalId !== target.key) throw new HttpError(409, 'Tracks are not proven duplicates.')
  return { source, target, proof, alreadyRetired: false as const }
}

export async function previewInboxTrackRetirement(store: Store, request: RetirementRequest) {
  const { proof, alreadyRetired } = await prepare(store, request)
  return { ...request, retirement: proof, alreadyRetired }
}

/** Archive the authoritative legacy payload and atomically install the retirement fence.
 * Archive is separate from the active library and is kept for migration rollback. */
export async function commitInboxTrackRetirement(store: Store, request: RetirementRequest) {
  const { source, target, proof, alreadyRetired } = await prepare(store, request)
  if (alreadyRetired) return proof
  if (!target._etag || !source._etag) throw new Error('Missing private migration ETag.')
  const sequence = (source.sequence ?? 0) + 1
  const content = JSON.stringify({ retiredTo: target.key, sourceHash: source.hash })
  const hash = digest(content)
  const id = store.currentId(source.key)
  const archive = { id: archiveId(source.key, source.hash), trackId: store.partition, userId: store.userId,
    kind: 'personal-sync-migration-backup', key: source.key, hash: source.hash, payload: { ...source.payload },
    canonicalId: target.key, createdAt: Date.now() }
  const tombstone = { id, trackId: store.partition, userId: store.userId, kind: 'personal-sync',
    key: source.key, hash, schemaVersion: 2, sequence, versionId: store.versionId(source.key, hash, sequence),
    createdAt: Math.max(Date.now(), source.createdAt + 1), retirement: { ...proof, ghostKeys: { ...proof.ghostKeys } }, retiredSourceHash: source.hash,
    payload: { ...encodeContent(content, store.maximum) } }
  ensureDocumentFits(archive)
  ensureDocumentFits(tombstone)
  const operations: OperationInput[] = [
    { operationType: 'Patch', id: target.id, ifMatch: target._etag,
      resourceBody: { operations: [{ op: PatchOperationType.set, path: '/hash', value: target.hash }] } },
    { operationType: 'Create', resourceBody: archive },
    source.schemaVersion === 2
      ? { operationType: 'Replace', id, ifMatch: source._etag, resourceBody: tombstone }
      : { operationType: 'Create', resourceBody: tombstone },
  ]
  try {
    const result = await withCosmosRetry(() => store.container.items.batch(operations, store.partition))
    if (result.result?.length !== operations.length || !result.result.every(item => item.statusCode >= 200 && item.statusCode < 300)) {
      throw new HttpError(409, 'Private migration changed; retry synchronization.')
    }
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)) throw new HttpError(409, 'Private migration changed; retry synchronization.')
    throw error
  }
  return proof
}
