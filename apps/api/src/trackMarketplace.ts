import type { Container } from '@azure/cosmos'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { decodeContent, encodeContent, ensureDocumentFits, type CompressedContent } from './compressedContent.js'
import { digest, isDigest, MAX_TRACK_BYTES } from './trackBackup.js'
import { HttpError } from './http.js'
import { validatePublication } from './publicationValidation.js'
import { normalizeDisplayName } from '../../../src/domain/track/trackCreator.js'

export interface PublicTrackListing {
  readonly trackId: string
  readonly revision: string
  readonly name: string
  readonly author: string
  readonly authorVerified: boolean
  readonly publishedAt: number
  readonly isOwner: boolean
}
export interface PublicTrackPage { readonly items: readonly PublicTrackListing[]; readonly cursor?: string }
export interface PublicTrackRow {
  readonly id: 'published'
  readonly trackId: string
  readonly userId: string
  readonly localTrackId: string
  readonly kind: 'public-track'
  readonly revision: string
  readonly name: string
  readonly author: string
  readonly authorVerified: boolean
  readonly publishedAt: number
  readonly payload: CompressedContent
  readonly _etag?: string
}
export type PublicTrackMetadata = Omit<PublicTrackRow, 'payload' | '_etag'>
export interface TrackMarketplaceStore {
  publish(userId: string, localTrackId: string, content: string, author: string, authorVerified: boolean, now: number): Promise<PublicTrackRow>
  unpublish(userId: string, trackId: string): Promise<void>
  list(cursor?: string): Promise<{ rows: readonly PublicTrackMetadata[]; cursor?: string }>
  read(trackId: string): Promise<PublicTrackRow | null>
}

export function publicTrackId(userId: string, localTrackId: string): string {
  return digest(JSON.stringify(['public-track-v1', userId, localTrackId]))
}
function listing(row: PublicTrackMetadata, owner: string): PublicTrackListing {
  const { trackId, revision, name, author, authorVerified, publishedAt, userId } = row
  if (row.kind !== 'public-track' || row.id !== 'published' || !isDigest(trackId) || !isDigest(revision) ||
      typeof name !== 'string' || !name || typeof author !== 'string' || !author || !Number.isSafeInteger(publishedAt)) {
    throw new Error('Invalid public track listing.')
  }
  return { trackId, revision, name, author, authorVerified: authorVerified === true, publishedAt, isOwner: userId === owner }
}
function trackAndName(content: string): { localTrackId: string; name: string; creatorName?: string } {
  if (Buffer.byteLength(content, 'utf8') > MAX_TRACK_BYTES) throw new HttpError(413, 'Track is too large.')
  let envelope: unknown
  try { envelope = JSON.parse(content) } catch { throw new HttpError(400, 'Invalid track JSON.') }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) throw new HttpError(400, 'Invalid track export.')
  let source = envelope as { format?: unknown; original?: unknown; track?: unknown }
  if (source.format === 'trackforge-track-reply') {
    if (typeof source.original !== 'string') throw new HttpError(400, 'Invalid track reply.')
    let original: unknown
    try { original = JSON.parse(source.original) } catch { throw new HttpError(400, 'Invalid track reply.') }
    if (!original || typeof original !== 'object' || Array.isArray(original)) throw new HttpError(400, 'Invalid track reply.')
    source = original as typeof source
  }
  const track = source.track
  if (!track || typeof track !== 'object' || Array.isArray(track)) throw new HttpError(400, 'Invalid track export.')
  const value = track as { id?: unknown; name?: unknown; creator?: { name?: unknown } }
  if (typeof value.id !== 'string' || !value.id.trim() || value.id.length > 256 || typeof value.name !== 'string' || !value.name.trim()) {
    throw new HttpError(400, 'Invalid track metadata.')
  }
  const creatorName = typeof value.creator?.name === 'string' ? normalizeDisplayName(value.creator.name.normalize('NFKC')) : undefined
  return { localTrackId: value.id, name: value.name.trim().slice(0, 128), ...(creatorName ? { creatorName } : {}) }
}

/** Authenticated public catalog operations. Public content contains only rows explicitly published by their owner. */
export class TrackMarketplace {
  constructor(private readonly store: TrackMarketplaceStore,
    private readonly validate: typeof validatePublication = validatePublication) {}
  async publish(userId: string, localTrackId: string, content: string, now: number, accountName?: string | null): Promise<PublicTrackListing> {
    const parsed = trackAndName(content)
    if (parsed.localTrackId !== localTrackId) throw new HttpError(400, 'Track ID does not match the exported track.')
    const validation = await this.validate(content)
    if (!validation.valid) throw new HttpError(400, 'Track is not valid for public publishing.')
    if (!validation.signatureVerified || !validation.creatorGhostVerified) throw new HttpError(400, 'A valid signed creator ghost is required to publish this track.')
    const trusted = accountName ? normalizeDisplayName(accountName) : undefined
    const author = parsed.creatorName ?? trusted ?? 'Unknown creator'
    const row = await this.store.publish(userId, localTrackId, content, author,
      Boolean(parsed.creatorName && trusted && parsed.creatorName === trusted), now)
    if (row.revision !== digest(content)) throw new Error('Published track revision mismatch.')
    return listing(row, userId)
  }
  async findOwned(userId: string, localTrackId: string): Promise<PublicTrackPage> {
    if (!localTrackId.trim() || localTrackId.length > 128) throw new HttpError(400, 'Invalid local track ID.')
    const row = await this.store.read(publicTrackId(userId, localTrackId))
    if (!row) return { items: [] }
    if (row.userId !== userId || row.localTrackId !== localTrackId) throw new Error('Invalid public track owner.')
    return { items: [listing(row, userId)] }
  }
  async unpublish(userId: string, trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new HttpError(404, 'Public track not found.')
    await this.store.unpublish(userId, trackId)
  }
  async list(userId: string, cursor?: string): Promise<PublicTrackPage> {
    const page = await this.store.list(cursor)
    return { items: page.rows.map(row => listing(row, userId)), ...(page.cursor ? { cursor: page.cursor } : {}) }
  }
  async download(userId: string, trackId: string) {
    if (!isDigest(trackId)) throw new HttpError(404, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (!row || row.kind !== 'public-track' || row.trackId !== trackId) throw new HttpError(404, 'Public track not found.')
    const content = decodeContent(row.payload, MAX_TRACK_BYTES)
    if (digest(content) !== row.revision) throw new Error('Published track content is corrupted.')
    return { ...listing(row, userId), content }
  }
}

export function cosmosTrackMarketplace(config: ApiConfig): TrackMarketplaceStore {
  const container: Container = cosmosContainer(config, 'tracks')
  async function read(trackId: string): Promise<PublicTrackRow | null> {
    try {
      const { resource } = await withCosmosRetry(() => container.item('published', trackId).read<PublicTrackRow>())
      return resource ?? null
    } catch (error) { if (isNotFoundError(error)) return null; throw error }
  }
  return {
    async publish(userId, localTrackId, content, author, authorVerified, now) {
      const trackId = publicTrackId(userId, localTrackId)
      const revision = digest(content)
      const existing = await read(trackId)
      const parsed = trackAndName(content)
      const row: PublicTrackRow = { id: 'published', trackId, userId, localTrackId, kind: 'public-track', revision,
        name: parsed.name, author, authorVerified, publishedAt: now, payload: encodeContent(content, MAX_TRACK_BYTES) }
      ensureDocumentFits(row)
      try {
        if (existing) {
          if (existing.userId !== userId || existing.localTrackId !== localTrackId || existing.kind !== 'public-track' || !existing._etag) {
            throw new Error('Public track ownership record is invalid.')
          }
          await withCosmosRetry(() => container.item('published', trackId).replace(row, { accessCondition: { type: 'IfMatch', condition: existing._etag! } }))
        } else await withCosmosRetry(() => container.items.create(row))
      } catch (error) {
        if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
        const committed = await read(trackId)
        if (!committed || committed.userId !== userId) throw new HttpError(409, 'Public track changed. Retry publishing.')
        if (committed.revision !== revision) throw new HttpError(409, 'Public track changed. Retry publishing.')
        return committed
      }
      return row
    },
    async unpublish(userId, trackId) {
      const row = await read(trackId)
      if (!row || row.kind !== 'public-track' || row.userId !== userId || row.trackId !== trackId) throw new HttpError(404, 'Public track not found.')
      if (!row._etag) throw new Error('Public track has no concurrency token.')
      try { await withCosmosRetry(() => container.item('published', trackId).delete({ accessCondition: { type: 'IfMatch', condition: row._etag! } })) }
      catch (error) { if (isPreconditionFailedError(error)) throw new HttpError(409, 'Public track changed. Retry unpublishing.'); if (!isNotFoundError(error)) throw error }
    },
    async list(cursor) {
      const iterator = container.items.query<PublicTrackMetadata>({
        query: "SELECT c.id,c.trackId,c.userId,c.kind,c.revision,c.name,c.author,c.authorVerified,c.publishedAt,c.localTrackId FROM c WHERE c.kind = @kind ORDER BY c.publishedAt DESC",
        parameters: [{ name: '@kind', value: 'public-track' }],
      }, { maxItemCount: 25, ...(cursor ? { continuationToken: cursor } : {}) })
      const page = await iterator.fetchNext()
      return { rows: page.resources, ...(page.continuationToken ? { cursor: page.continuationToken } : {}) }
    },
    read,
  }
}
