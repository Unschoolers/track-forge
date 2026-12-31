import type { Container } from '@azure/cosmos'
import { digest, isDigest } from './trackBackup.js'
import { encodeContent, ensureDocumentFits, type CompressedContent } from '../infrastructure/compressedContent.js'
import type { InboxRetirementProof } from './publicationValidation.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

export const kinds = { track: ['tracks', 'trackId', 6_000_000], score: ['records', 'leaderboardId', 500_000],
  ghost: ['ghosts', 'ghostId', 1_000_000] } as const
export type Kind = keyof typeof kinds
export interface ReceivedReplayReference { readonly messageId: string; readonly hash: string }
export interface SyncMetadata { id: string; key: string; hash: string; createdAt: number; drift?: true }
export type SyncRow = SyncMetadata & { userId: string; kind: 'personal-sync'; schemaVersion?: number;
  versionId?: string; sequence?: number; retirement?: InboxRetirementProof; retiredSourceHash?: string; retirementMigrated?: true; retirementReplay?: ReceivedReplayReference }
export type SyncDocument = SyncRow & { payload: CompressedContent; _etag?: string }
export const currentId = (kind: Kind, key: string) => digest(JSON.stringify(['personal-sync-current', kind, key]))
export const versionId = (kind: Kind, key: string, hash: string, sequence: number) => digest(JSON.stringify([kind, key, hash, sequence]))
export const projection = 'c.id, c.key, c.hash, c.createdAt, c.userId, c.kind, c.schemaVersion, c.versionId, c.sequence, c.retirement, c.retiredSourceHash, c.retirementMigrated, c.retirementReplay, c.drift'

function syncVersionId(row: SyncRow, kind: Kind): string {
  const { schemaVersion, key, hash, sequence } = row
  if (schemaVersion === 2) {
    if (row.id !== currentId(kind, key) || typeof sequence !== 'number' || !Number.isSafeInteger(sequence) ||
        sequence < 1 || row.versionId !== versionId(kind, key, hash, sequence)) throw new Error('Invalid current sync item.')
    return row.versionId
  }
  if (schemaVersion !== undefined || row.id !== digest(JSON.stringify([kind, key, hash]))) throw new Error('Invalid legacy sync item.')
  return row.id
}

export function metadata(row: SyncRow, userId: string, kind: Kind): SyncMetadata {
  if (row.userId !== userId || row.kind !== 'personal-sync' || !isDigest(row.id) || !isDigest(row.hash) ||
      typeof row.key !== 'string' || !row.key || row.key.length > 512 || !Number.isSafeInteger(row.createdAt)) throw new Error('Invalid private sync item.')
  return { id: syncVersionId(row, kind), key: row.key, hash: row.hash, createdAt: row.createdAt,
    ...(row.drift === true ? { drift: true } : {}) }
}
export function newer(candidate: SyncRow, previous?: SyncRow): boolean {
  if (!previous) return true
  if ((candidate.schemaVersion === 2) !== (previous.schemaVersion === 2)) return candidate.schemaVersion === 2
  return candidate.createdAt > previous.createdAt || (candidate.createdAt === previous.createdAt && candidate.id > previous.id)
}

export function createSyncStore(container: Container, userId: string, kind: Kind, driftTrackSync = false) {
  const [, partitionField, maximum] = kinds[kind]
  const partition = digest(JSON.stringify(['personal-sync', userId]))
  const read = async (id: string) => {
    try { return (await withCosmosRetry(() => container.item(id, partition).read<SyncDocument>())).resource ?? null }
    catch (error) { if (isNotFoundError(error)) return null; throw error }
  }
  const scope = [{ name: '@kind', value: 'personal-sync' }, { name: '@user', value: userId }]
  const filter = ` FROM c WHERE c.kind = @kind AND c.userId = @user${kind === 'track' && !driftTrackSync ? ' AND NOT IS_DEFINED(c.drift)' : ''}`
  const readCurrent = async (key: string) => {
    const row = await read(currentId(kind, key))
    if (row) {
      metadata(row, userId, kind)
      if (row.schemaVersion !== 2 || row.key !== key || !row._etag) throw new Error('Invalid current sync document.')
    }
    return row
  }
  // Existing immutable documents are deliberately left alone. Before the first
  // current save, use the latest legacy snapshot, not an arbitrary older one.
  const latestLegacy = async (key: string) => {
    const result = await container.items.query<SyncRow>({
      query: `SELECT ${projection}${filter} AND c.key = @key`,
      parameters: [...scope, { name: '@key', value: key }],
    }, { partitionKey: partition }).fetchAll()
    let latest: SyncRow | undefined
    for (const row of result.resources) {
      metadata(row, userId, kind)
      if (row.key !== key) throw new Error('Invalid sync key.')
      if (newer(row, latest)) latest = row
    }
    return latest
  }
  return { userId, kind, maximum, partitionField, partition, container, read, readCurrent, latestLegacy, scope, filter, driftTrackSync }
}
export type SyncStore = ReturnType<typeof createSyncStore>


/** Shared current-row format for ordinary saves and migration destinations. */
export function currentSyncDocument(store: Pick<SyncStore, 'kind' | 'partitionField' | 'partition' | 'userId' | 'maximum'>,
  key: string, content: string, hash: string, { previous, drift }: { previous: SyncRow | undefined; drift: true | undefined }) {
  const sequence = (previous?.schemaVersion === 2 ? previous.sequence ?? 0 : 0) + 1
  if (!Number.isSafeInteger(sequence)) throw new Error('Invalid sync sequence.')
  const document = { id: currentId(store.kind, key), [store.partitionField]: store.partition, userId: store.userId,
    kind: 'personal-sync' as const, key, hash, schemaVersion: 2, sequence, versionId: versionId(store.kind, key, hash, sequence),
    createdAt: Math.max(Date.now(), (previous?.createdAt ?? 0) + 1), payload: encodeContent(content, store.maximum),
    ...(drift ? { drift } : {}) }
  ensureDocumentFits(document)
  return document
}
