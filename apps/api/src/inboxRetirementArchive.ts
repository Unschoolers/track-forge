import type { Container } from '@azure/cosmos'
import { HttpError } from './http.js'
import { digest, isDigest } from './trackBackup.js'
import { decodeContent, type CompressedContent } from './compressedContent.js'
import { withCosmosRetry } from './cosmosErrors.js'
import type { InboxRetirementProof } from './publicationValidation.js'

interface RetirementSnapshot {
  readonly key: string
  readonly hash: string
  readonly userId: string
  readonly retirement?: InboxRetirementProof
  readonly retiredSourceHash?: string
  readonly payload: CompressedContent
}
interface RetirementStore {
  readonly container: Container
  readonly partition: string
  readonly userId: string
  readonly maximum: number
  readonly latest: (key: string) => Promise<RetirementSnapshot | null>
}

export function verifiedContent(row: Pick<RetirementSnapshot, 'payload' | 'hash'>, maximum: number): string {
  const content = decodeContent(row.payload, maximum)
  if (digest(content) !== row.hash) throw new Error('Corrupted private migration snapshot.')
  return content
}

export function archiveId(key: string, hash: string): string {
  return digest(JSON.stringify(['inbox-track-migration-backup-v1', key, hash]))
}

export interface RetirementArchive {
  readonly kind: 'personal-sync-migration-backup'
  readonly id: string
  readonly trackId: string
  readonly userId: string
  readonly key: string
  readonly hash: string
  readonly canonicalId: string
  readonly payload: CompressedContent
  readonly _etag?: string
}

/** Point-read only the archive referenced by this authenticated account's tombstone. */
export async function recoverInboxRetirementArchive(store: RetirementStore, key: string) {
  if (!key || key.length > 512) throw new HttpError(400, 'Invalid retired track key.')
  const source = await store.latest(key)
  const proof = source?.retirement
  const hash = source?.retiredSourceHash
  if (!source || !proof || !hash || !isDigest(hash) || source.key !== key ||
      source.userId !== store.userId || proof.owner !== store.userId) throw new HttpError(404, 'Retired track archive not found.')
  const id = archiveId(key, hash)
  const archive = (await withCosmosRetry(() => store.container.item(id, store.partition).read<RetirementArchive>())).resource
  if (!archive || archive.kind !== 'personal-sync-migration-backup' || archive.id !== id ||
      archive.trackId !== store.partition || archive.userId !== store.userId || archive.key !== key ||
      archive.hash !== hash || archive.canonicalId !== proof.canonicalId) throw new Error('Invalid retired track archive.')
  return { key, hash, content: verifiedContent(archive, store.maximum), retirement: proof }
}
