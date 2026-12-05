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
import { COMMUNITY_POLICY_VERSION, type BlockedCreator } from '../../../src/domain/community/publicContentPolicy.js'
import { creatorSafetyKey, type PublicContentSafety, type ReportInput } from './publicContentSafety.js'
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
  readonly moderated?: boolean
  readonly policyVersion?: string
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
  hide?(trackId: string, revision: string): Promise<void>
  readReviewMetadata?(trackId: string): Promise<Pick<PublicTrackRow, 'name' | 'author' | 'revision' | 'moderated'> | undefined>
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
    private readonly validate: typeof validatePublication = validatePublication,
    private readonly safety?: PublicContentSafety) {}
  private async visible(viewer: string, row: PublicTrackMetadata, blocked?: ReadonlySet<string>,
    authorChecks?: Map<string, Promise<boolean>>): Promise<boolean> {
    if (row.moderated) return false
    if (!this.safety) return true
    const key = creatorSafetyKey(row.userId)
    if (blocked?.has(key) || (!blocked && (await this.safety.blocked(viewer)).some(entry => entry.key === key))) return false
    let pending = authorChecks?.get(key)
    if (!pending) {
      pending = this.safety.suspended(key)
      authorChecks?.set(key, pending)
    }
    return !await pending
  }
  async report(viewer: string, trackId: string, input: ReportInput, now: number) {
    if (!isDigest(trackId)) throw new HttpError(404, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (!row || row.moderated || row.userId === viewer) throw new HttpError(404, 'Reportable track not found.')
    if (row.revision !== input.revision) throw new HttpError(409, 'This track was updated. Refresh the marketplace.')
    await this.safety?.report(viewer, trackId, creatorSafetyKey(row.userId), input, now)
  }
  async blockCreator(viewer: string, trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new HttpError(404, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (!row || row.moderated || row.userId === viewer) throw new HttpError(404, 'Creator not found.')
    const creator: BlockedCreator = { key: creatorSafetyKey(row.userId), name: row.author }
    await this.safety?.setBlock(viewer, creator)
  }
  async publish(userId: string, localTrackId: string, content: string, now: number, accountName?: string | null): Promise<PublicTrackListing> {
    if (await this.safety?.suspended(creatorSafetyKey(userId))) throw new HttpError(403, 'Your access to public publishing is suspended.')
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
    if (!row || row.moderated) return { items: [] }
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
    const blocked = new Set((await this.safety?.blocked(userId) ?? []).map(entry => entry.key))
    const checks = new Map<string, Promise<boolean>>()
    const visible = await Promise.all(page.rows.map(row => this.visible(userId, row, blocked, checks)))
    const items = await Promise.all(page.rows.filter((_, index) => visible[index]).map(async row => listing(row, userId, row.userId === userId ? 0 : await this.store.readVote(userId, row))))
    return { items, ...(page.cursor ? { cursor: page.cursor } : {}) }
  }
  async vote(userId: string, trackId: string, revision: unknown, value: unknown): Promise<PublicTrackListing> {
    if (!isDigest(trackId) || !isDigest(revision) || (value !== -1 && value !== 0 && value !== 1)) {
      throw new HttpError(400, 'Invalid track vote.')
    }
    if (this.safety) {
      const current = await this.store.read(trackId)
      if (!current || !await this.visible(userId, current)) throw new HttpError(404, 'Public track not found.')
    }
    const row = await this.store.vote(userId, trackId, revision, value)
    return listing(row, userId, value)
  }
  async download(userId: string, trackId: string) {
    if (!isDigest(trackId)) throw new HttpError(404, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (row?.kind !== 'public-track' || row.trackId !== trackId || !await this.visible(userId, row)) throw new HttpError(404, 'Public track not found.')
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
      if (existing?.moderated) throw new HttpError(403, 'This publication was removed by moderation.')
      const parsed = trackAndName(content)
      const row: PublicTrackRow = { id: 'published', trackId, userId, localTrackId, kind: 'public-track', revision,
        name: parsed.name, author, authorVerified, publishedAt: now, score: existing?.score ?? 0, policyVersion: COMMUNITY_POLICY_VERSION,
        voteEpoch: existing ? existing.voteEpoch ?? trackId : randomUUID(), ...(preview ? { preview } : {}), payload: encodeContent(content, MAX_TRACK_BYTES) }
      ensureDocumentFits(row)
      try {
        if (existing) {
          const etag = existing._etag
          if (existing.userId !== userId || existing.localTrackId !== localTrackId || existing.kind !== 'public-track' || !etag) {
            throw new Error('Public track ownership record is invalid.')
          }
          await withCosmosRetry(() => container.item('published', trackId).replace(row, { accessCondition: { type: 'IfMatch', condition: etag } }))
        } else await withCosmosRetry(() => container.items.create(row))
      } catch (error) {
        if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
        const committed = await read(trackId)
        if (!committed || committed.userId !== userId) throw new HttpError(409, 'Public track changed. Retry publishing.')
        if (committed.moderated) throw new HttpError(403, 'This publication was removed by moderation.')
        if (committed.revision !== revision) throw new HttpError(409, 'Public track changed. Retry publishing.')
        return committed
      }
      return row
    },
    async readReviewMetadata(trackId) {
      const result = await withCosmosRetry(() => container.items.query<Pick<PublicTrackRow, 'name' | 'author' | 'revision' | 'moderated'>>({
        query: 'SELECT TOP 1 c.name,c.author,c.revision,c.moderated FROM c WHERE c.id = @id AND c.kind = @kind',
        parameters: [{ name: '@id', value: 'published' }, { name: '@kind', value: 'public-track' }],
      }, { partitionKey: trackId, maxItemCount: 1 }).fetchAll())
      return result.resources[0]
    },
    async hide(trackId, revision) {
      const row = await read(trackId)
      if (!row) throw new HttpError(409, 'Track was already unpublished. Dismiss the report or take action on the creator.')
      const etag = row._etag
      if (row.revision !== revision || !etag) throw new HttpError(409, 'Publication changed. Review the current version first.')
      if (row.moderated) return
      try {
        await withCosmosRetry(() => container.item('published', trackId).replace({ ...row, moderated: true }, {
          accessCondition: { type: 'IfMatch', condition: etag },
        }))
      } catch (error) { if (isPreconditionFailedError(error)) throw new HttpError(409, 'Publication changed. Review the current version first.'); throw error }
    },
    async unpublish(userId, trackId) {
      const row = await read(trackId)
      if (row?.kind !== 'public-track' || row.userId !== userId || row.trackId !== trackId) throw new HttpError(404, 'Public track not found.')
      if (row.moderated) return
      const etag = row._etag
      if (!etag) throw new Error('Public track has no concurrency token.')
      try { await withCosmosRetry(() => container.item('published', trackId).delete({ accessCondition: { type: 'IfMatch', condition: etag } })) }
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
    const row = await readPublishedTrack(container, trackId)
    if (row && (row.kind !== 'public-track' || row.trackId !== trackId || !row._etag)) throw new Error('Invalid published track.')
    validateVoteTarget(row, userId, revision)
    const epoch = row?.voteEpoch ?? trackId
    const previous = vote && vote.epoch === epoch && row ? vote.value : 0
    if (previous === value && (!vote || previous !== 0)) return row ?? null
    const next = row && previous !== value ? { ...row, score: publicTrackVoteScore(row.score ?? 0, previous, value), voteEpoch: epoch } : undefined
    const outcome = await commitTrackVote(container, userId, trackId, vote, value, epoch, row, next)
    if (outcome !== undefined) return outcome
  }
  throw new HttpError(409, 'Track votes changed. Please retry.')
}

async function readPublishedTrack(container: Container, trackId: string): Promise<PublicTrackRow | undefined> {
  try { return (await withCosmosRetry(() => container.item('published', trackId).read<PublicTrackRow>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

function validateVoteTarget(row: PublicTrackRow | undefined, userId: string, revision?: string): void {
  if (revision === undefined) return
  if (!row || row.moderated) throw new HttpError(404, 'Public track not found.')
  if (row.userId === userId) throw new HttpError(403, 'You cannot vote for your own track.')
  if (row.revision !== revision) throw new HttpError(409, 'Track was updated. Refresh the market.')
}

async function commitTrackVote(container: Container, userId: string, trackId: string, vote: PublicVoteRow | null,
  value: PublicTrackVote, epoch: string, row: PublicTrackRow | undefined,
  next: PublicTrackRow | undefined): Promise<PublicTrackRow | null | undefined> {
  const voteDocument = { id: publicTrackVoteId(userId), trackId, userId, kind: 'public-track-vote', epoch, value }
  const operation = voteOperation(vote, voteDocument, value)
  if (!operation) return row ?? null
  try {
    return await applyTrackVoteBatch(container, trackId, operation, row, next)
  } catch (error) {
    if (isRetryableVoteError(error)) return undefined
    throw error
  }
}

function voteOperation(vote: PublicVoteRow | null, document: { id: string; trackId: string; userId: string;
  kind: string; epoch: string; value: PublicTrackVote }, value: PublicTrackVote) {
  if (!vote) return value === 0 ? undefined : { operationType: 'Create' as const, resourceBody: document }
  const etag = vote._etag
  if (!etag) throw new Error('Invalid stored public vote.')
  return value === 0
    ? { operationType: 'Delete' as const, id: vote.id, ifMatch: etag }
    : { operationType: 'Replace' as const, id: vote.id, ifMatch: etag, resourceBody: document }
}

function publicationVoteOperation(next: PublicTrackRow, etag: string | undefined) {
  if (!etag) throw new Error('Invalid published track.')
  return { operationType: 'Replace' as const, id: 'published', ifMatch: etag, resourceBody: { ...next, payload: { ...next.payload } } }
}

async function applyTrackVoteBatch(container: Container, trackId: string, operation: NonNullable<ReturnType<typeof voteOperation>>,
  row: PublicTrackRow | undefined, next: PublicTrackRow | undefined): Promise<PublicTrackRow | null | undefined> {
  const etag = row?._etag
  const operations = [operation, ...(next ? [publicationVoteOperation(next, etag)] : [])]
  const result = await container.items.batch(operations, trackId)
  const statuses = result.result?.map(item => item.statusCode) ?? []
  if (statuses.length === operations.length && statuses.every(code => code >= 200 && code < 300)) return next ?? row ?? null
  if (statuses.some(code => code === 404 || code === 409 || code === 412)) return undefined
  throw new Error('Public vote transaction failed: ' + statuses.join(','))
}

function isRetryableVoteError(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined
  return [error, cause].some(item => isNotFoundError(item) || isConflictError(item) || isPreconditionFailedError(item))
}

/** Account erasure removes the vote and its contribution, including orphaned votes
 * from unpublished tracks. Other accounts' votes are never touched. */
export async function erasePublicTrackVote(container: Container, userId: string, trackId: string): Promise<void> {
  await changePublicTrackVote(container, userId, trackId, 0)
}

const catalogProjection = 'SELECT c.id,c.trackId,c.userId,c.kind,c.revision,c.name,c.author,c.authorVerified,c.publishedAt,c.localTrackId,c.score,c.voteEpoch,c.preview,c.moderated FROM c WHERE c.kind = @kind AND (NOT IS_DEFINED(c.moderated) OR c.moderated = false)'
const topPhases = [
  ' AND c.score > 0 ORDER BY c.score DESC',
  ' AND (NOT IS_DEFINED(c.score) OR c.score = 0) ORDER BY c.publishedAt DESC',
  ' AND c.score < 0 ORDER BY c.score DESC',
] as const
/** Legacy listings without score are neutral, not lower than downvoted tracks.
 * Three indexed ranges keep Top global without scanning or downloading payloads. */
export async function listPublicTrackRows(container: Container, cursor: string | undefined, sort: PublicTrackSort, search = ''): Promise<{ rows: readonly PublicTrackMetadata[]; cursor?: string }> {
  const initial = parseTopCursor(cursor, sort)
  let phase = initial.phase
  let token = initial.token
  for (; phase < (sort === 'top' ? topPhases.length : 1); phase++) {
    const page = await fetchCatalogPage(container, sort, search, phase, token)
    if (sort === 'new') return { rows: page.rows, ...(page.token ? { cursor: page.token } : {}) }
    if (page.token) return { rows: page.rows, cursor: JSON.stringify({ phase, token: page.token }) }
    if (page.rows.length) return { rows: page.rows, ...(phase + 1 < topPhases.length ? { cursor: JSON.stringify({ phase: phase + 1 }) } : {}) }
    token = undefined
  }
  return { rows: [] }
}

function parseTopCursor(cursor: string | undefined, sort: PublicTrackSort): { phase: number; token?: string } {
  if (sort !== 'top' || !cursor) return { phase: 0, ...(cursor ? { token: cursor } : {}) }
  let value: { phase?: unknown; token?: unknown }
  try { value = JSON.parse(cursor) } catch { throw new HttpError(400, 'Invalid Top cursor.') }
  if (!value || typeof value.phase !== 'number' || !Number.isInteger(value.phase) || value.phase < 0 || value.phase >= topPhases.length ||
      (value.token !== undefined && typeof value.token !== 'string')) throw new HttpError(400, 'Invalid Top cursor.')
  return { phase: value.phase, ...(typeof value.token === 'string' ? { token: value.token } : {}) }
}

async function fetchCatalogPage(container: Container, sort: PublicTrackSort, search: string, phase: number,
  token?: string): Promise<{ rows: PublicTrackMetadata[]; token?: string }> {
  const suffix = sort === 'top' ? topPhases[phase] : ' ORDER BY c.publishedAt DESC'
  const iterator = container.items.query<PublicTrackMetadata>({
    query: catalogProjection + (search ? ' AND (CONTAINS(c.name, @search, true) OR CONTAINS(c.author, @search, true))' : '') + suffix,
    parameters: [{ name: '@kind', value: 'public-track' }, ...(search ? [{ name: '@search', value: search }] : [])],
  }, { maxItemCount: 25, ...(token ? { continuationToken: token } : {}) })
  const page = await fetchResumablePage(iterator)
  const rows = page.resources ?? []
  if (!Array.isArray(rows)) throw new Error('Invalid Cosmos catalog page.')
  return { rows, ...(page.continuationToken ? { token: page.continuationToken } : {}) }
}

async function fetchResumablePage(iterator: {
  fetchNext: () => Promise<{ resources?: PublicTrackMetadata[]; continuationToken?: string }>
  hasMoreResults: () => boolean
}) {
  // SDK intermediate empty pages without tokens must be resumed, but only until a useful page appears.
  let page = await iterator.fetchNext()
  let rows = page.resources ?? []
  for (let emptyPages = 0; !rows.length && !page.continuationToken && iterator.hasMoreResults(); emptyPages++) {
    if (emptyPages >= 32) throw new Error('Catalog iterator did not produce a resumable page.')
    page = await iterator.fetchNext()
    rows = page.resources ?? []
  }
  return page
}

