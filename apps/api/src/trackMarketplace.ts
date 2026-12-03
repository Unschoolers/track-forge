import { randomUUID } from 'node:crypto'
import type { Container } from '@azure/cosmos'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { decodeContent, encodeContent, ensureDocumentFits, type CompressedContent } from './compressedContent.js'
import { digest, isDigest, MAX_TRACK_BYTES } from './trackBackup.js'
import { HttpError } from './http.js'
import { validatePublication } from './publicationValidation.js'
import { decodeCatalogPreview, type TrackCatalogPreview } from '../../../src/domain/track/catalogPreview.js'
import { normalizeDisplayName } from '../../../src/domain/track/trackCreator.js'

export type PublicTrackVote = -1 | 0 | 1
export type PublicTrackSort = 'new' | 'top'

export interface PublicTrackListing {
  readonly trackId: string
  readonly revision: string
  readonly name: string
  readonly author: string
  readonly authorVerified: boolean
  readonly publishedAt: number
  readonly isOwner: boolean
  readonly score: number
  readonly myVote: PublicTrackVote
  readonly preview?: TrackCatalogPreview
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
  readonly score?: number
  readonly voteEpoch?: string
  readonly preview?: TrackCatalogPreview
  readonly payload: CompressedContent
  readonly _etag?: string
}
export type PublicTrackMetadata = Omit<PublicTrackRow, 'payload' | '_etag'>
export interface TrackMarketplaceStore {
  publish(userId: string, localTrackId: string, content: string, author: string, authorVerified: boolean, now: number, preview?: TrackCatalogPreview): Promise<PublicTrackRow>
  unpublish(userId: string, trackId: string): Promise<void>
  list(cursor?: string, sort?: PublicTrackSort, search?: string): Promise<{ rows: readonly PublicTrackMetadata[]; cursor?: string }>
  read(trackId: string): Promise<PublicTrackRow | null>
  readVote(userId: string, row: PublicTrackMetadata): Promise<PublicTrackVote>
  vote(userId: string, trackId: string, revision: string, value: PublicTrackVote): Promise<PublicTrackRow>
}

export function publicTrackId(userId: string, localTrackId: string): string {
  return digest(JSON.stringify(['public-track-v1', userId, localTrackId]))
}
function listing(row: PublicTrackMetadata, owner: string, myVote: PublicTrackVote = 0): PublicTrackListing {
  const { trackId, revision, name, author, authorVerified, publishedAt, userId } = row
  if (row.kind !== 'public-track' || row.id !== 'published' || !isDigest(trackId) || !isDigest(revision) ||
      typeof name !== 'string' || !name || typeof author !== 'string' || !author || !Number.isSafeInteger(publishedAt)) {
    throw new Error('Invalid public track listing.')
  }
  const score = row.score ?? 0
  if (!Number.isSafeInteger(score)) throw new Error('Invalid public track score.')
  const preview = decodeCatalogPreview(row.preview)
  return { trackId, revision, name, author, authorVerified: authorVerified === true, publishedAt, isOwner: userId === owner, score, myVote, ...(preview ? { preview } : {}) }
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
      Boolean(parsed.creatorName && trusted && parsed.creatorName === trusted), now, validation.preview)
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
  async list(userId: string, cursor?: string, sort: PublicTrackSort = 'new', search = ''): Promise<PublicTrackPage> {
    if (search.length > 128) throw new HttpError(400, 'Search is too long.')
    const page = await this.store.list(cursor, sort, search.trim())
    const items = await Promise.all(page.rows.map(async row => listing(row, userId, row.userId === userId ? 0 : await this.store.readVote(userId, row))))
    return { items, ...(page.cursor ? { cursor: page.cursor } : {}) }
  }
  async vote(userId: string, trackId: string, revision: unknown, value: unknown): Promise<PublicTrackListing> {
    if (!isDigest(trackId) || !isDigest(revision) || (value !== -1 && value !== 0 && value !== 1)) {
      throw new HttpError(400, 'Invalid track vote.')
    }
    const row = await this.store.vote(userId, trackId, revision, value)
    return listing(row, userId, value)
  }
  async download(userId: string, trackId: string) {
    if (!isDigest(trackId)) throw new HttpError(404, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (!row || row.kind !== 'public-track' || row.trackId !== trackId) throw new HttpError(404, 'Public track not found.')
    if (row.userId === userId) throw new HttpError(403, 'You cannot download your own publication. Open it in your track library.')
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
    async publish(userId, localTrackId, content, author, authorVerified, now, preview) {
      const trackId = publicTrackId(userId, localTrackId)
      const revision = digest(content)
      const existing = await read(trackId)
      const parsed = trackAndName(content)
      const row: PublicTrackRow = { id: 'published', trackId, userId, localTrackId, kind: 'public-track', revision,
        name: parsed.name, author, authorVerified, publishedAt: now, score: existing?.score ?? 0,
        voteEpoch: existing ? existing.voteEpoch ?? trackId : randomUUID(), ...(preview ? { preview } : {}), payload: encodeContent(content, MAX_TRACK_BYTES) }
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
    async list(cursor, sort = 'new', search = '') {
      return listPublicTrackRows(container, cursor, sort, search)
    },
    read,
    async readVote(userId, row) {
      if (row.score === undefined && row.voteEpoch === undefined) return 0
      const vote = await readPublicVote(container, userId, row.trackId)
      return vote?.epoch === (row.voteEpoch ?? row.trackId) ? vote.value : 0
    },
    async vote(userId, trackId, revision, value) {
      const row = await changePublicTrackVote(container, userId, trackId, value, revision)
      if (!row) throw new HttpError(404, 'Public track not found.')
      return row
    },
  }
}

interface PublicVoteRow {
  readonly id: string
  readonly trackId: string
  readonly userId: string
  readonly kind: 'public-track-vote'
  readonly epoch: string
  readonly value: -1 | 1
  readonly _etag?: string
}
export function publicTrackVoteId(userId: string): string {
  return digest(JSON.stringify(['public-track-vote', userId]))
}
async function readPublicVote(container: Container, userId: string, trackId: string): Promise<PublicVoteRow | null> {
  try {
    const { resource } = await withCosmosRetry(() => container.item(publicTrackVoteId(userId), trackId).read<PublicVoteRow>())
    if (!resource) return null
    if (resource.kind !== 'public-track-vote' || resource.userId !== userId || resource.trackId !== trackId ||
        resource.id !== publicTrackVoteId(userId) || (resource.value !== -1 && resource.value !== 1) ||
        typeof resource.epoch !== 'string' || !resource._etag) throw new Error('Invalid stored public vote.')
    return resource
  } catch (error) { if (isNotFoundError(error)) return null; throw error }
}

export function publicTrackVoteScore(score: number, previous: PublicTrackVote, next: PublicTrackVote): number {
  const result = score - previous + next
  if (!Number.isSafeInteger(result)) throw new Error('Invalid public vote score.')
  return result
}

/** The listing and one per-account vote share the track partition. ETag plus
 * transactional batch makes an absolute vote idempotent, including retries. */
async function changePublicTrackVote(container: Container, userId: string, trackId: string,
  value: PublicTrackVote, revision?: string): Promise<PublicTrackRow | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const vote = await readPublicVote(container, userId, trackId)
    let row: PublicTrackRow | undefined
    try {
      row = (await withCosmosRetry(() => container.item('published', trackId).read<PublicTrackRow>())).resource
    } catch (error) { if (!isNotFoundError(error)) throw error }
    if (row && (row.kind !== 'public-track' || row.trackId !== trackId || !row._etag)) throw new Error('Invalid published track.')
    if (revision !== undefined) {
      if (!row) throw new HttpError(404, 'Public track not found.')
      if (row.userId === userId) throw new HttpError(403, 'You cannot vote for your own track.')
      if (row.revision !== revision) throw new HttpError(409, 'Track was updated. Refresh the market.')
    }
    const epoch = row?.voteEpoch ?? trackId
    const previous = vote && vote.epoch === epoch && row ? vote.value : 0
    if (previous === value && (!vote || previous !== 0)) return row ?? null
    const voteDocument = { id: publicTrackVoteId(userId), trackId, userId, kind: 'public-track-vote', epoch, value }
    const operation = value === 0
      ? vote ? { operationType: 'Delete' as const, id: vote.id, ifMatch: vote._etag! } : undefined
      : vote ? { operationType: 'Replace' as const, id: vote.id, ifMatch: vote._etag!, resourceBody: voteDocument }
        : { operationType: 'Create' as const, resourceBody: voteDocument }
    if (!operation) return row ?? null
    const next = row && previous !== value ? { ...row, score: publicTrackVoteScore(row.score ?? 0, previous, value), voteEpoch: epoch } : undefined
    try {
      const operations = [operation, ...(next ? [{ operationType: 'Replace' as const, id: 'published',
        ifMatch: row!._etag!, resourceBody: { ...next, payload: { ...next.payload } } }] : [])]
      const result = await container.items.batch(operations, trackId)
      const statuses = result.result?.map(item => item.statusCode) ?? []
      if (statuses.length === operations.length && statuses.every(code => code >= 200 && code < 300)) return next ?? row ?? null
      if (statuses.some(code => code === 404 || code === 409 || code === 412)) continue
      throw new Error('Public vote transaction failed: ' + statuses.join(','))
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined
      if (![error, cause].some(item => isNotFoundError(item) || isConflictError(item) || isPreconditionFailedError(item))) throw error
    }
  }
  throw new HttpError(409, 'Track votes changed. Please retry.')
}

/** Account erasure removes the vote and its contribution, including orphaned votes
 * from unpublished tracks. Other accounts' votes are never touched. */
export async function erasePublicTrackVote(container: Container, userId: string, trackId: string): Promise<void> {
  await changePublicTrackVote(container, userId, trackId, 0)
}

const catalogProjection = 'SELECT c.id,c.trackId,c.userId,c.kind,c.revision,c.name,c.author,c.authorVerified,c.publishedAt,c.localTrackId,c.score,c.voteEpoch,c.preview FROM c WHERE c.kind = @kind'
const PAGE_SIZE = 25
// The initial community catalog is small. Rank bounded metadata using the same
// date-indexed query as New, not a score ORDER BY that can fail on legacy rows
// or an unprovisioned range index. Never return a partially ranked catalog.
const MAX_RANKED_ROWS = 1000
const MAX_RANKED_PAGES = 100
type RankKey = { score: number; publishedAt: number; trackId: string }
function rankKey(row: PublicTrackMetadata): RankKey {
  return { score: row.score ?? 0, publishedAt: row.publishedAt, trackId: row.trackId }
}
function compareRank(a: RankKey, b: RankKey): number {
  return b.score - a.score || b.publishedAt - a.publishedAt || a.trackId.localeCompare(b.trackId)
}
function decodeRankCursor(cursor: string, search: string): RankKey {
  let value: unknown
  try { value = JSON.parse(cursor) } catch { throw new HttpError(400, 'Invalid Top cursor.') }
  if (!value || typeof value !== 'object') throw new HttpError(400, 'Invalid Top cursor.')
  const row = value as Record<string, unknown>
  if (row.version !== 1 || row.search !== digest(search) || !isDigest(row.trackId) ||
      typeof row.score !== 'number' || !Number.isSafeInteger(row.score) ||
      typeof row.publishedAt !== 'number' || !Number.isSafeInteger(row.publishedAt)) throw new HttpError(400, 'Invalid Top cursor.')
  return { score: row.score, publishedAt: row.publishedAt, trackId: row.trackId }
}
export function rankPublicTrackPage(rows: readonly PublicTrackMetadata[], cursor: string | undefined, search: string): { rows: readonly PublicTrackMetadata[]; cursor?: string } {
  const after = cursor ? decodeRankCursor(cursor, search) : undefined
  const ordered = [...rows].sort((a, b) => compareRank(rankKey(a), rankKey(b)))
  const matches = after ? ordered.filter(row => compareRank(rankKey(row), after) > 0) : ordered
  const page = matches.slice(0, PAGE_SIZE)
  const last = page.at(-1)
  return { rows: page, ...(matches.length > PAGE_SIZE && last ? {
    cursor: JSON.stringify({ version: 1, search: digest(search), ...rankKey(last) }),
  } : {}) }
}

export async function listPublicTrackRows(container: Container, cursor: string | undefined, sort: PublicTrackSort, search = ''): Promise<{ rows: readonly PublicTrackMetadata[]; cursor?: string }> {
  // Search is parameterized, case-insensitive and applied before pagination.
  const spec = {
    query: catalogProjection + (search ? ' AND (CONTAINS(c.name, @search, true) OR CONTAINS(c.author, @search, true))' : '') + ' ORDER BY c.publishedAt DESC',
    parameters: [{ name: '@kind', value: 'public-track' }, ...(search ? [{ name: '@search', value: search }] : [])],
  }
  if (sort === 'new') {
    const page = await container.items.query<PublicTrackMetadata>(spec, { maxItemCount: PAGE_SIZE, ...(cursor ? { continuationToken: cursor } : {}) }).fetchNext()
    return { rows: page.resources, ...(page.continuationToken ? { cursor: page.continuationToken } : {}) }
  }
  if (cursor) decodeRankCursor(cursor, search)
  const iterator = container.items.query<PublicTrackMetadata>(spec, { maxItemCount: 100 })
  const rows: PublicTrackMetadata[] = []
  let pages = 0
  while (iterator.hasMoreResults()) {
    const page = await iterator.fetchNext()
    rows.push(...page.resources)
    if (rows.length > MAX_RANKED_ROWS || ++pages > MAX_RANKED_PAGES) {
      throw new Error('Public catalog ranking budget exceeded; indexed ranking required.')
    }
  }
  return rankPublicTrackPage(rows, cursor, search)
}
