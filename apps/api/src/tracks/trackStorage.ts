import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { encodeContent, decodeContent, ensureDocumentFits, type CompressedContent } from '../infrastructure/compressedContent.js'
import { digest, MAX_TRACK_BYTES, type TrackBackupRevision, type TrackBackupStore, type GhostContentStore } from './trackBackup.js'

type TrackDocument = TrackBackupRevision & { readonly payload: CompressedContent }

function metadataOf(row: TrackBackupRevision): TrackBackupRevision {
  const { id, trackId, userId, localTrackId, kind, name, revision, formatVersion, bytes, createdAt } = row
  return { id, trackId, userId, localTrackId, kind, name, revision, formatVersion, bytes, createdAt }
}

export function cosmosTrackMetadata(config: ApiConfig): TrackBackupStore {
  const container = cosmosContainer(config, 'tracks')
  async function readRevision(trackId: string, revision: string) {
    try {
      const { resource } = await withCosmosRetry(() => container.item(revision, trackId).read<TrackDocument>())
      if (!resource) return null
      const metadata = metadataOf(resource)
      // Decompress only after the service has checked ownership.
      return { metadata, readContent: () => decodeContent(resource.payload, MAX_TRACK_BYTES) }
    } catch (error) {
      if (isNotFoundError(error)) return null
      throw error
    }
  }
  return {
    readRevision,
    async read(trackId, revision) { return (await readRevision(trackId, revision))?.metadata ?? null },
    async list(userId, cursor) {
      const iterator = container.items.query<TrackBackupRevision>({
        query: "SELECT c.id, c.trackId, c.userId, c.localTrackId, c.kind, c.name, c.revision, c.formatVersion, c.bytes, c.createdAt FROM c WHERE c.userId = @userId AND c.kind = @kind ORDER BY c.createdAt DESC",
        parameters: [{ name: "@userId", value: userId }, { name: "@kind", value: "private-track-revision" }],
      }, { maxItemCount: 25, ...(cursor ? { continuationToken: cursor } : {}) })
      const page = await iterator.fetchNext()
      return { items: page.resources.map(metadataOf), ...(page.continuationToken ? { cursor: page.continuationToken } : {}) }
    },
    async create(metadata, content) {
      const document: TrackDocument = { ...metadataOf(metadata), payload: encodeContent(content, MAX_TRACK_BYTES) }
      ensureDocumentFits(document)
      try { await withCosmosRetry(() => container.items.create(document)) }
      catch (error) { if (!isConflictError(error)) throw error }
    },
  }
}

interface GhostDocument {
  readonly id: string
  readonly ghostId: string
  readonly kind: 'verified-ghost'
  readonly payload: CompressedContent
}

/** Private immutable ghost content, addressed by account/category hash and content digest. */
export function cosmosGhostContent(config: ApiConfig, maximumBytes: number): GhostContentStore {
  const container = cosmosContainer(config, 'ghosts')
  function address(key: string) {
    const match = /^([a-f0-9]{64})\/([a-f0-9]{64})\.json$/.exec(key)
    const ghostId = match?.[1]
    const id = match?.[2]
    if (!ghostId || !id) throw new Error('Invalid ghost content key.')
    return { ghostId, id }
  }
  const read = async (key: string): Promise<string | null> => {
    const { ghostId, id } = address(key)
    try {
      const { resource } = await withCosmosRetry(() => container.item(id, ghostId).read<GhostDocument>())
      if (!resource) return null
      if (resource.kind !== 'verified-ghost' || resource.id !== id || resource.ghostId !== ghostId) throw new Error('Invalid ghost document.')
      const content = decodeContent(resource.payload, maximumBytes)
      if (digest(content) !== id) throw new Error('Verified ghost content is corrupted.')
      return content
    } catch (error) {
      if (isNotFoundError(error)) return null
      throw error
    }
  }
  return {
    read,
    async createOnly(key, content) {
      const { ghostId, id } = address(key)
      if (digest(content) !== id) throw new Error('Invalid ghost content digest.')
      const document: GhostDocument = { id, ghostId, kind: 'verified-ghost', payload: encodeContent(content, maximumBytes) }
      ensureDocumentFits(document)
      try { await withCosmosRetry(() => container.items.create(document)) }
      catch (error) {
        if (!isConflictError(error)) throw error
        if (await read(key) !== content) throw new Error('Immutable ghost content conflict.')
      }
    },
  }
}
