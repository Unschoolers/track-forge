import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomUUID } from 'node:crypto'
import type { Container, PatchOperationInput } from '@azure/cosmos'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { decodeContent, encodeContent, ensureDocumentFits, type CompressedContent } from '../infrastructure/compressedContent.js'
import { digest, isDigest, MAX_TRACK_BYTES } from '../tracks/trackBackup.js'
import { HttpError } from '../http/http.js'
import { validatePublication } from '../tracks/publicationValidation.js'
import { decodeCatalogPreview, type TrackCatalogPreview } from '../../../../src/domain/track/catalogPreview.js'
import { COMMUNITY_POLICY_VERSION, type BlockedCreator } from '../../../../src/domain/community/publicContentPolicy.js'
import { creatorSafetyKey, type PublicContentSafety, type ReportInput } from '../moderation/publicContentSafety.js'
import { normalizeDisplayName } from '../../../../src/domain/track/trackCreator.js'
import { classifyGhostDuration, isTrackShortCode, MAX_MARKETPLACE_SEARCH_CHARS, normalizeTrackTags, type TrackTagId } from '../../../../src/domain/track/trackDiscovery.js'
import type { DriftRules, RouteKind } from '../../../../src/domain/model.js'
import { verifyDriftPublication } from './driftPublicationWorker.js'

export type PublicTrackVote = -1 | 0 | 1
export type PublicTrackSort = 'new' | 'top'
export interface PublicTrackFilters {
  readonly kind?: 'all' | 'race' | 'drift'
  readonly environment?: string
  readonly duration?: 'short' | 'medium' | 'long'
  readonly tags?: readonly TrackTagId[]
  /** Internal, resolved from a visible published anchor; never a client-supplied account ID. */
  readonly creatorOwner?: string
}

export interface PublicTrackListing {
  readonly trackId: string
  readonly shortCode?: string
  readonly ghostTime?: number
  readonly routeKind?: RouteKind
  readonly drift?: DriftRules
  readonly tags?: readonly TrackTagId[]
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
export interface PublicTrackPage { readonly items: readonly PublicTrackListing[]; readonly cursor?: string; readonly creatorOf?: string }
export interface PublicTrackRow {
  readonly id: 'published'
  readonly trackId: string
  readonly shortCode?: string
  readonly ghostTime?: number
  readonly routeKind?: RouteKind
  readonly drift?: DriftRules
  readonly tags?: readonly TrackTagId[]
  readonly discoveryVersion?: 1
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
type VoteVisibility = (row: PublicTrackMetadata) => Promise<boolean>
type PublicTrackDiscovery = Pick<PublicTrackRow, 'name' | 'ghostTime' | 'tags' | 'routeKind' | 'drift'>
interface PublicTrackPublication {
  author: string
  authorVerified: boolean
  now: number
  preview?: TrackCatalogPreview | undefined
  discovery?: PublicTrackDiscovery | undefined
}
interface CreatorCatalogOptions {
  cursor?: string | undefined
  sort?: PublicTrackSort
  search?: string
  filters?: PublicTrackFilters
}
export interface TrackMarketplaceStore {
  publish(userId: string, localTrackId: string, content: string, publication: PublicTrackPublication): Promise<PublicTrackRow>
  unpublish(userId: string, trackId: string): Promise<void>
  list(cursor?: string, sort?: PublicTrackSort, search?: string, filters?: PublicTrackFilters): Promise<{ rows: readonly PublicTrackMetadata[]; cursor?: string }>
  read(trackId: string): Promise<PublicTrackRow | null>
  readMetadata?(trackId: string): Promise<PublicTrackMetadata | null>
  hide?(trackId: string, revision: string): Promise<void>
  readReviewMetadata?(trackId: string): Promise<Pick<PublicTrackRow, 'name' | 'author' | 'revision' | 'moderated'> | undefined>
  readVote(userId: string, row: PublicTrackMetadata): Promise<PublicTrackVote>
  vote(userId: string, trackId: string, revision: string, value: PublicTrackVote, visible: VoteVisibility): Promise<PublicTrackMetadata>
}

export function publicTrackId(userId: string, localTrackId: string): string {
  return digest(JSON.stringify(['public-track-v1', userId, localTrackId]))
}
function nonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}
function requirePublicTrackMetadata(row: PublicTrackMetadata): void {
  const { trackId, revision, name, author, publishedAt } = row
  if (row.kind !== 'public-track' || row.id !== 'published' || !isDigest(trackId) || !isDigest(revision) ||
      !nonemptyString(name) || !nonemptyString(author) || !Number.isSafeInteger(publishedAt)) {
    throw new Error('Invalid public track listing.')
  }
}
function listing(row: PublicTrackMetadata, owner: string, myVote: PublicTrackVote = 0): PublicTrackListing {
  requirePublicTrackMetadata(row)
  const { trackId, revision, name, author, authorVerified, publishedAt, userId, shortCode, ghostTime } = row
  const score = row.score ?? 0
  if (!Number.isSafeInteger(score)) throw new Error('Invalid public track score.')
  if (row.shortCode !== undefined && !isShortCode(row.shortCode)) throw new Error('Invalid public track code.')
  if (row.ghostTime !== undefined && !validGhostTime(row.ghostTime)) throw new Error('Invalid public track ghost time.')
  const tags = row.tags === undefined ? undefined : normalizeTrackTags(row.tags)
  if (row.tags !== undefined && !tags) throw new Error('Invalid public track tags.')
  return { trackId, ...listingDiscovery(shortCode, ghostTime, tags, decodeCatalogPreview(row.preview)),
    ...publicationDiscipline(row),
    revision, name, author, authorVerified: authorVerified === true,
    publishedAt, isOwner: userId === owner, score, myVote }
}

function publicationDiscipline({ routeKind, drift }: Pick<PublicTrackRow, 'routeKind' | 'drift'>) {
  return { ...(routeKind ? { routeKind } : {}), ...(drift ? { drift } : {}) }
}
function listingDiscovery(shortCode: string | undefined, ghostTime: number | undefined,
  tags: readonly TrackTagId[] | undefined, preview: TrackCatalogPreview | undefined) {
  return { ...(shortCode ? { shortCode } : {}), ...(ghostTime !== undefined ? { ghostTime } : {}),
    ...(tags ? { tags } : {}), ...(preview ? { preview } : {}) }
}
const isShortCode = isTrackShortCode
function validGhostTime(value: unknown): value is number { return classifyGhostDuration(value) !== 'unknown' }
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function exportedTrackId(content: string): string {
  let root: unknown
  try { root = JSON.parse(content) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track export.') }
  if (!isRecord(root)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track export.')
  let envelope = root
  if (envelope.format === 'trackforge-track-reply') {
    if (typeof envelope.original !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid signed track reply.')
    try { root = JSON.parse(envelope.original) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid signed track reply.') }
    if (!isRecord(root)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid signed track reply.')
    envelope = root
  }
  if (!isRecord(envelope.track)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track export.')
  const id = envelope.track.id
  if (typeof id !== 'string' || !id.trim() || id.length > 256) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track metadata.')
  return id
}
type ReadyPublication = Extract<Awaited<ReturnType<typeof validatePublication>>, { valid: true }>
interface PreparePublicationOptions {
  readonly localTrackId: string
  readonly content: string
  readonly accountName?: string | null | undefined
  readonly driftProof?: unknown
}

async function requirePublicationProof(validation: ReadyPublication, driftProof: unknown): Promise<void> {
  const { driftLayout, signatureVerified, creatorGhostVerified } = validation
  if (driftLayout) {
    if (!signatureVerified || driftProof === undefined || !await verifyDriftPublication({ layout: driftLayout, proof: driftProof })) {
      throw new HttpError(HTTP_STATUS.badRequest, 'A valid Drift finish is required to publish this course.')
    }
    return
  }
  if (driftProof !== undefined || !signatureVerified || !creatorGhostVerified) {
    throw new HttpError(HTTP_STATUS.badRequest, 'A valid signed creator ghost is required to publish this track.')
  }
}

async function preparePublication(validate: typeof validatePublication, { content, localTrackId, accountName, driftProof }: PreparePublicationOptions):
Promise<{ readonly author: string; readonly authorVerified: boolean; readonly validation: ReadyPublication; readonly discovery: PublicTrackDiscovery }> {
  const validation = await validate(content)
  if (!validation.valid) throw new HttpError(HTTP_STATUS.badRequest, 'Track is not valid for public publishing.')
  if (exportedTrackId(content) !== localTrackId) throw new HttpError(HTTP_STATUS.badRequest, 'Track ID does not match the exported track.')
  await requirePublicationProof(validation, driftProof)
  const trusted = accountName ? normalizeDisplayName(accountName) : undefined
  const creatorName = normalizeDisplayName(validation.track.creator?.name.normalize('NFKC'))
  return { validation, author: creatorName ?? trusted ?? 'Unknown creator', authorVerified: Boolean(creatorName && trusted && creatorName === trusted),
    discovery: { name: validation.track.name.trim().slice(0, 128), routeKind: validation.routeKind,
      ...(validation.driftLayout ? { drift: { seconds: validation.driftLayout.seconds, laps: validation.driftLayout.laps } }
        : { ghostTime: validation.track.creatorChallenge?.time }),
      tags: normalizeTrackTags(validation.track.tags) } }
}

function validateCatalogFilters(search: string, filters: PublicTrackFilters): void {
  if (search.length > MAX_MARKETPLACE_SEARCH_CHARS) throw new HttpError(HTTP_STATUS.badRequest, 'Search is too long.')
  if (filters.duration !== undefined && !['short', 'medium', 'long'].includes(filters.duration)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid ghost duration filter.')
  if (filters.tags !== undefined && (!filters.tags.length || !normalizeTrackTags(filters.tags))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track tag filter.')
  if (filters.environment !== undefined && !/^[a-z0-9-]{1,32}$/.test(filters.environment)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid environment filter.')
}

/** Authenticated public catalog operations. Public content contains only rows explicitly published by their owner. */
export class TrackMarketplace {
  constructor(private readonly store: TrackMarketplaceStore,
    private readonly validate: typeof validatePublication = validatePublication,
    private readonly safety?: PublicContentSafety) {}
  private async visible(viewer: string, row: PublicTrackMetadata): Promise<boolean> {
    if (row.moderated) return false
    if (!this.safety) return true
    const key = creatorSafetyKey(row.userId)
    if ((await this.safety.blocked(viewer)).some(entry => entry.key === key)) return false
    return !await this.safety.suspended(key)
  }
  private async visibleCatalogRows(viewer: string, rows: readonly PublicTrackMetadata[]): Promise<readonly PublicTrackMetadata[]> {
    const candidates = rows.filter(row => !row.moderated)
    if (!this.safety || !candidates.length) return candidates
    const blocked = new Set((await this.safety.blocked(viewer)).map(entry => entry.key))
    const unblocked = candidates.map(row => ({ row, key: creatorSafetyKey(row.userId) }))
      .filter(({ key }) => !blocked.has(key))
    if (!unblocked.length) return []
    const suspended = await this.safety.suspendedAmong([...new Set(unblocked.map(({ key }) => key))])
    return unblocked.filter(({ key }) => !suspended.has(key)).map(({ row }) => row)
  }
  async report(viewer: string, trackId: string, input: ReportInput, now: number) {
    if (!isDigest(trackId)) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (!row || row.moderated || row.userId === viewer) throw new HttpError(HTTP_STATUS.notFound, 'Reportable track not found.')
    if (row.revision !== input.revision) throw new HttpError(HTTP_STATUS.conflict, 'This track was updated. Refresh the marketplace.')
    await this.safety?.report(viewer, trackId, creatorSafetyKey(row.userId), input, now)
  }
  async blockCreator(viewer: string, trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (!row || row.moderated || row.userId === viewer) throw new HttpError(HTTP_STATUS.notFound, 'Creator not found.')
    const creator: BlockedCreator = { key: creatorSafetyKey(row.userId), name: row.author }
    await this.safety?.setBlock(viewer, creator)
  }
  async publish(userId: string, localTrackId: string, content: string, now: number,
    attribution?: string | null | Pick<PreparePublicationOptions, 'accountName' | 'driftProof'>): Promise<PublicTrackListing> {
    if (await this.safety?.suspended(creatorSafetyKey(userId))) throw new HttpError(HTTP_STATUS.forbidden, 'Your access to public publishing is suspended.')
    const options = attribution && typeof attribution === 'object' ? attribution : { accountName: attribution }
    const prepared = await preparePublication(this.validate, { content, localTrackId, ...options })
    const row = await this.store.publish(userId, localTrackId, content, {
      author: prepared.author, authorVerified: prepared.authorVerified, now,
      preview: prepared.validation.preview, discovery: prepared.discovery,
    })
    if (row.revision !== digest(content)) throw new Error('Published track revision mismatch.')
    return listing(row, userId)
  }
  async findOwned(userId: string, localTrackId: string): Promise<PublicTrackPage> {
    if (!localTrackId.trim() || localTrackId.length > 128) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid local track ID.')
    const row = await this.store.read(publicTrackId(userId, localTrackId))
    if (!row || row.moderated) return { items: [] }
    if (row.userId !== userId || row.localTrackId !== localTrackId) throw new Error('Invalid public track owner.')
    return { items: [listing(row, userId)] }
  }
  async unpublish(userId: string, trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
    await this.store.unpublish(userId, trackId)
  }
  /** Internal identity resolution; never expose the publisher account ID to the client. */
  async resolveCreator(userId: string, anchor: string): Promise<string> {
    if (!isDigest(anchor)) throw new HttpError(HTTP_STATUS.notFound, 'Creator not found.')
    const row = await (this.store.readMetadata ? this.store.readMetadata(anchor) : this.store.read(anchor))
    if (row?.kind !== 'public-track' || row.id !== 'published' || row.trackId !== anchor ||
        !await this.visible(userId, row)) throw new HttpError(HTTP_STATUS.notFound, 'Creator not found.')
    return row.userId
  }
  async listByCreator(userId: string, anchor: string, { cursor, sort = 'new', search = '', filters = {} }: CreatorCatalogOptions = {}): Promise<PublicTrackPage> {
    const creatorOwner = await this.resolveCreator(userId, anchor)
    const page = await this.list(userId, cursor, sort, search, { ...filters, creatorOwner })
    return { ...page, creatorOf: anchor }
  }
  async list(userId: string, cursor?: string, sort: PublicTrackSort = 'new', search = '', filters: PublicTrackFilters = {}): Promise<PublicTrackPage> {
    validateCatalogFilters(search, filters)
    const page = await this.store.list(cursor, sort, search.trim(), filters)
    if (filters.creatorOwner && page.rows.some(row => row.userId !== filters.creatorOwner)) throw new Error('Creator catalog scope mismatch.')
    const visible = await this.visibleCatalogRows(userId, page.rows)
    const items = await Promise.all(visible.map(async row => listing(row, userId, row.userId === userId ? 0 : await this.store.readVote(userId, row))))
    return { items, ...(page.cursor ? { cursor: page.cursor } : {}) }
  }
  async vote(userId: string, trackId: string, revision: unknown, value: unknown): Promise<PublicTrackListing> {
    if (!isDigest(trackId) || !isDigest(revision) || (value !== -1 && value !== 0 && value !== 1)) {
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track vote.')
    }
    const row = await this.store.vote(userId, trackId, revision, value, current => this.visible(userId, current))
    return listing(row, userId, value)
  }
  /** Internal ranked authorization. The current publication, not a downloaded
   * client copy or the author's display name, is the authority. */
  async rankedRevision(userId: string, trackId: string, revision: string) {
    return this.cupRevision(userId, trackId, revision, 'race')
  }

  async cupRevision(userId: string, trackId: string, revision: string, kind: 'race' | 'drift') {
    if (!this.safety) throw new Error('Ranked publication safety is not configured.')
    if (!isDigest(trackId) || !isDigest(revision)) throw new HttpError(HTTP_STATUS.notFound, 'Public race not found.')
    const row = await this.store.read(trackId)
    if (!rankedPublication(row, trackId, revision) || Boolean(row.drift) !== (kind === 'drift') || !await this.visible(userId, row)) {
      throw new HttpError(HTTP_STATUS.notFound, 'Public race revision not found.')
    }
    if (await this.safety.suspended(creatorSafetyKey(userId))) throw new HttpError(HTTP_STATUS.forbidden, 'Access to public competition is suspended.')
    const content = decodeContent(row.payload, MAX_TRACK_BYTES)
    if (digest(content) !== revision) throw new Error('Published race content is corrupted.')
    return { trackId, revision, publisher: row.userId, content }
  }

  async download(userId: string, trackId: string) {
    if (!isDigest(trackId)) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
    const row = await this.store.read(trackId)
    if (row?.kind !== 'public-track' || row.trackId !== trackId || !await this.visible(userId, row)) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
    if (row.userId === userId) throw new HttpError(HTTP_STATUS.forbidden, 'You cannot download your own publication. Open it in your track library.')
    const content = decodeContent(row.payload, MAX_TRACK_BYTES)
    if (digest(content) !== row.revision) throw new Error('Published track content is corrupted.')
    return { ...listing(row, userId), content }
  }
}

function rankedPublication(row: PublicTrackRow | null, id: string, revision: string): row is PublicTrackRow {
  return row?.kind === 'public-track' && row.id === 'published' && row.trackId === id &&
    row.trackId === publicTrackId(row.userId, row.localTrackId) && row.revision === revision
}

function verifiedPublicationRetry(committed: PublicTrackRow | null, userId: string, revision: string): PublicTrackRow {
  if (!committed || committed.userId !== userId) throw new HttpError(HTTP_STATUS.conflict, 'Public track changed. Retry publishing.')
  if (committed.moderated) throw new HttpError(HTTP_STATUS.forbidden, 'This publication was removed by moderation.')
  if (committed.revision !== revision) throw new HttpError(HTTP_STATUS.conflict, 'Public track changed. Retry publishing.')
  return committed
}

function publicationDiscovery(discovery: PublicTrackDiscovery | undefined, existing: PublicTrackRow | null,
  preview: TrackCatalogPreview | undefined) {
  const ghostTime = discovery?.ghostTime
  const tags = discovery ? normalizeTrackTags(discovery.tags) : existing?.tags
  return { name: discovery?.name ?? existing?.name ?? 'Unknown track',
    ...listingDiscovery(undefined, validGhostTime(ghostTime) ? ghostTime : undefined, tags, preview),
    ...publicationDiscipline(discovery ?? {}),
    discoveryVersion: 1 as const }
}

function publicTrackWriteEtag(existing: PublicTrackRow, userId: string, localTrackId: string): string {
  if (existing.userId !== userId || existing.localTrackId !== localTrackId || existing.kind !== 'public-track' || !existing._etag) {
    throw new Error('Public track ownership record is invalid.')
  }
  return existing._etag
}

function publicTrackPublisher(container: Container, read: TrackMarketplaceStore['read']): TrackMarketplaceStore['publish'] {
  return async (userId, localTrackId, content, { author, authorVerified, now, preview, discovery }) => {
    const trackId = publicTrackId(userId, localTrackId)
    const revision = digest(content)
    const existing = await read(trackId)
    if (existing?.moderated) throw new HttpError(HTTP_STATUS.forbidden, 'This publication was removed by moderation.')
    const shortCode = await reservePublicTrackCode(container, trackId, userId, existing?.shortCode)
    const row: PublicTrackRow = { id: 'published', trackId, userId, localTrackId, kind: 'public-track', revision,
      shortCode, ...publicationDiscovery(discovery, existing, preview), author, authorVerified, publishedAt: now,
      score: existing?.score ?? 0, policyVersion: COMMUNITY_POLICY_VERSION,
      voteEpoch: existing ? existing.voteEpoch ?? trackId : randomUUID(), payload: encodeContent(content, MAX_TRACK_BYTES) }
    ensureDocumentFits(row)
    try {
      if (existing) {
        const etag = publicTrackWriteEtag(existing, userId, localTrackId)
        await withCosmosRetry(() => container.item('published', trackId).replace(row, { accessCondition: { type: 'IfMatch', condition: etag } }))
      } else await withCosmosRetry(() => container.items.create(row))
    } catch (error) {
      if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
      const committed = await read(trackId)
      return verifiedPublicationRetry(committed, userId, revision)
    }
    return row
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
    publish: publicTrackPublisher(container, read),
    async readMetadata(trackId) {
      const result = await withCosmosRetry(() => container.items.query<PublicTrackMetadata>({
        query: `${catalogProjection} AND c.id = @id`,
        parameters: [{ name: '@kind', value: 'public-track' }, { name: '@id', value: 'published' }],
      }, { partitionKey: trackId, maxItemCount: 1 }).fetchAll())
      return result.resources[0] ?? null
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
      if (!row) throw new HttpError(HTTP_STATUS.conflict, 'Track was already unpublished. Dismiss the report or take action on the creator.')
      const etag = row._etag
      if (row.revision !== revision || !etag) throw new HttpError(HTTP_STATUS.conflict, 'Publication changed. Review the current version first.')
      if (row.moderated) return
      try {
        await withCosmosRetry(() => container.item('published', trackId).replace({ ...row, moderated: true }, {
          accessCondition: { type: 'IfMatch', condition: etag },
        }))
      } catch (error) { if (isPreconditionFailedError(error)) throw new HttpError(HTTP_STATUS.conflict, 'Publication changed. Review the current version first.'); throw error }
    },
    async unpublish(userId, trackId) {
      const row = await read(trackId)
      if (row?.kind !== 'public-track' || row.userId !== userId || row.trackId !== trackId) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
      if (row.moderated) return
      const etag = row._etag
      if (!etag) throw new Error('Public track has no concurrency token.')
      try { await withCosmosRetry(() => container.item('published', trackId).delete({ accessCondition: { type: 'IfMatch', condition: etag } })) }
      catch (error) { if (isPreconditionFailedError(error)) throw new HttpError(HTTP_STATUS.conflict, 'Public track changed. Retry unpublishing.'); if (!isNotFoundError(error)) throw error }
    },
    async list(cursor, sort = 'new', search = '', filters = {}) {
      return listPublicTrackRows(container, cursor, sort, search, filters)
    },
    read,
    async readVote(userId, row) {
      if (row.score === undefined && row.voteEpoch === undefined) return 0
      const vote = await readPublicVote(container, userId, row.trackId)
      return voteForEpoch(vote, row.voteEpoch ?? row.trackId)
    },
    async vote(userId, trackId, revision, value, visible) {
      const row = await changePublicTrackVote(container, userId, trackId, value, { revision, visible })
      if (!row) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
      return row
    },
  }
}

const PUBLIC_CODE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const PUBLIC_CODE_SPACE = 36n ** 5n
const PUBLIC_CODE_ID = 'public-code-index'
const PUBLIC_CODE_CLAIM_ID = 'public-code-claim'
interface PublicCodeIndex {
  readonly id: typeof PUBLIC_CODE_ID
  readonly trackId: string
  readonly kind: 'public-track-code-index'
  readonly code: string
  readonly ownerTrackId?: string
  readonly userId?: string
  readonly _etag?: string
}
interface PublicCodeClaim {
  readonly id: typeof PUBLIC_CODE_CLAIM_ID
  readonly trackId: string
  readonly kind: 'public-track-code-claim'
  readonly code: string
  readonly userId: string
}
function codeCandidate(trackId: string, attempt: number): string {
  let number = BigInt(`0x${digest(JSON.stringify(['public-track-code-v1', trackId, attempt])).slice(0, 16)}`) % PUBLIC_CODE_SPACE
  let result = ''
  for (let position = 0; position < 5; position++) {
    result = PUBLIC_CODE_ALPHABET[Number(number % 36n)] + result
    number /= 36n
  }
  return result
}
async function readPublicCodeIndex(container: Container, code: string): Promise<PublicCodeIndex | null> {
  try {
    const { resource } = await withCosmosRetry(() => container.item(PUBLIC_CODE_ID, `public-code:${code}`).read<PublicCodeIndex>())
    return resource ?? null
  } catch (error) { if (isNotFoundError(error)) return null; throw error }
}
async function readPublicCodeClaim(container: Container, trackId: string): Promise<PublicCodeClaim | null> {
  try {
    const { resource } = await withCosmosRetry(() => container.item(PUBLIC_CODE_CLAIM_ID, trackId).read<PublicCodeClaim>())
    return resource ?? null
  } catch (error) { if (isNotFoundError(error)) return null; throw error }
}
async function savePublicCodeClaim(container: Container, trackId: string, userId: string, code: string): Promise<void> {
  const claim: PublicCodeClaim = { id: PUBLIC_CODE_CLAIM_ID, trackId, kind: 'public-track-code-claim', code, userId }
  try { await withCosmosRetry(() => container.items.create(claim)) }
  catch (error) {
    if (!isConflictError(error)) throw error
    const committed = await readPublicCodeClaim(container, trackId)
    if (committed?.code !== code || committed.userId !== userId) throw new Error('Public track code claim changed unexpectedly.')
  }
}
function ownsPublicCode(index: PublicCodeIndex | null, code: string, trackId: string, userId: string): boolean {
  return index?.id === PUBLIC_CODE_ID && index.kind === 'public-track-code-index' &&
    index.trackId === `public-code:${code}` && index.code === code &&
    index.ownerTrackId === trackId && index.userId === userId
}

function validatePublicCodeClaim(claim: PublicCodeClaim, trackId: string, userId: string, publishedCode?: string): void {
  if (claim.id !== PUBLIC_CODE_CLAIM_ID || claim.kind !== 'public-track-code-claim' || claim.trackId !== trackId ||
      claim.userId !== userId || !isShortCode(claim.code) || (publishedCode && publishedCode !== claim.code)) throw new Error('Invalid public track code claim.')
}

/** Index creation is the uniqueness lock. The candidate sequence is deterministic so a retry
 * can recover an index write whose response was lost before its per-track claim was written. */
export async function reservePublicTrackCode(container: Container, trackId: string, userId: string, publishedCode?: string,
  candidateForAttempt: (trackId: string, attempt: number) => string = codeCandidate): Promise<string> {
  const claim = await readPublicCodeClaim(container, trackId)
  if (claim) {
    validatePublicCodeClaim(claim, trackId, userId, publishedCode)
    const index = await readPublicCodeIndex(container, claim.code)
    if (!ownsPublicCode(index, claim.code, trackId, userId)) throw new Error('Public track code index is inconsistent.')
    return claim.code
  }
  if (publishedCode && !isShortCode(publishedCode)) throw new Error('Invalid stored public track code.')
  for (let attempt = 0; attempt < 256; attempt++) {
    const code = publishedCode ?? candidateForAttempt(trackId, attempt)
    if (!isShortCode(code)) throw new Error('Invalid generated public track code.')
    const index = await readOrCreatePublicCodeIndex(container, code, trackId, userId)
    if (ownsPublicCode(index, code, trackId, userId)) {
      await savePublicCodeClaim(container, trackId, userId, code)
      return code
    }
    if (publishedCode) throw new Error('Stored public track code is owned by another track.')
  }
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Could not reserve a public track code. Retry publishing.')
}

async function readOrCreatePublicCodeIndex(container: Container, code: string, trackId: string, userId: string): Promise<PublicCodeIndex | null> {
  const index = await readPublicCodeIndex(container, code)
  if (index) return index
  const candidate: PublicCodeIndex = { id: PUBLIC_CODE_ID, trackId: `public-code:${code}`,
    kind: 'public-track-code-index', code, ownerTrackId: trackId, userId }
  try {
    await withCosmosRetry(() => container.items.create(candidate))
    return candidate
  } catch (error) {
    if (!isConflictError(error)) throw error
    return readPublicCodeIndex(container, code)
  }
}

function legacyPublicationEtag(row: PublicTrackRow): string {
  if (row.kind !== 'public-track' || row.id !== 'published' || !isDigest(row.trackId) || !row.userId || !row._etag) {
    throw new Error('Invalid legacy public track row.')
  }
  return row._etag
}

function verifiedDiscovery(validation: Awaited<ReturnType<typeof validatePublication>>): validation is ReadyPublication {
  return validation.valid && validation.signatureVerified && validation.creatorGhostVerified
}

async function backfillReplacement(container: Container, row: PublicTrackRow, validation: ReadyPublication): Promise<PublicTrackRow> {
  const track = validation.track
  const shortCode = await reservePublicTrackCode(container, row.trackId, row.userId, row.shortCode)
  const ghostTime = track.creatorChallenge?.time
  const replacement: PublicTrackRow = { ...row, name: track.name.trim().slice(0, 128),
    ...listingDiscovery(shortCode, validGhostTime(ghostTime) ? ghostTime : undefined, normalizeTrackTags(track.tags), validation.preview), discoveryVersion: 1 }
  ensureDocumentFits(replacement)
  return replacement
}

async function replaceDiscoveryRow(container: Container, row: PublicTrackRow, replacement: PublicTrackRow, etag: string): Promise<boolean> {
  try {
    await withCosmosRetry(() => container.item(row.id, row.trackId).replace(replacement, {
      accessCondition: { type: 'IfMatch', condition: etag },
    }))
    return true
  } catch (error) {
    if (isPreconditionFailedError(error) || isNotFoundError(error)) return false
    throw error
  }
}

export async function backfillPublicTrackDiscovery(container: Container, maxItems: number, apply: boolean, cursor?: string,
  validate: typeof validatePublication = validatePublication): Promise<{ readonly inspected: number; readonly updated: number; readonly skipped: number; readonly conflicts: number; readonly cursor?: string }> {
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) throw new Error('Discovery backfill page limit must be from 1 to 100.')
  const iterator = container.items.query<PublicTrackRow>({
    query: 'SELECT * FROM c WHERE c.kind = @kind AND NOT IS_DEFINED(c.discoveryVersion)',
    parameters: [{ name: '@kind', value: 'public-track' }],
  }, { maxItemCount: maxItems, ...(cursor ? { continuationToken: cursor } : {}) })
  async function nextDiscoveryPage() {
    let page = await iterator.fetchNext()
    for (let emptyPages = 0; !page.resources?.length && iterator.hasMoreResults(); emptyPages++) {
      if (emptyPages >= 32) throw new Error('Discovery backfill iterator did not produce a resumable page.')
      page = await iterator.fetchNext()
    }
    return page
  }
  let inspected = 0
  let updated = 0
  let skipped = 0
  let conflicts = 0
  const invalidTrackIds: string[] = []
  if (iterator.hasMoreResults()) {
    const page = await nextDiscoveryPage()
    for (const row of page.resources ?? []) {
      inspected++
      const outcome = await backfillDiscoveryRow(container, row, apply, validate)
      if (outcome === 'updated') {
        updated++
        continue
      }
      skipped++
      if (outcome === 'conflict') conflicts++
      else invalidTrackIds.push(row.trackId)
    }
    cursor = page.continuationToken || undefined
  }
  if (invalidTrackIds.length) process.stderr.write(`Discovery backfill validation skipped track ids: ${invalidTrackIds.join(',')}\n`)
  return { inspected, updated, skipped, conflicts, ...(cursor ? { cursor } : {}) }
}

async function backfillDiscoveryRow(container: Container, row: PublicTrackRow, apply: boolean, validate: typeof validatePublication): Promise<'updated' | 'invalid' | 'conflict'> {
  const etag = legacyPublicationEtag(row)
  const content = decodeContent(row.payload, MAX_TRACK_BYTES)
  if (digest(content) !== row.revision) throw new Error('Legacy public track content is corrupted.')
  const validation = await validate(content)
  if (!verifiedDiscovery(validation)) return 'invalid'
  if (!apply) return 'updated'
  const replacement = await backfillReplacement(container, row, validation)
  return await replaceDiscoveryRow(container, row, replacement, etag) ? 'updated' : 'conflict'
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
interface PublicVoteTarget {
  revision: string
  visible: VoteVisibility
}
type VotePublication = PublicTrackMetadata & Pick<PublicTrackRow, '_etag'>
type VoteScoreUpdate = Pick<Required<PublicTrackMetadata>, 'score' | 'voteEpoch'>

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

function voteForEpoch(vote: PublicVoteRow | null, epoch: string): PublicTrackVote {
  return vote?.epoch === epoch ? vote.value : 0
}

/** The listing and one per-account vote share the track partition. ETag plus
 * transactional batch makes an absolute vote idempotent, including retries. */
async function changePublicTrackVote(container: Container, userId: string, trackId: string,
  value: PublicTrackVote, target?: PublicVoteTarget): Promise<PublicTrackMetadata | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const vote = await readPublicVote(container, userId, trackId)
    const row = await readVotePublication(container, trackId)
    await validateVoteTarget(row, userId, target)
    const epoch = row?.voteEpoch ?? trackId
    const previous = row ? voteForEpoch(vote, epoch) : 0
    if (previous === value && previous !== 0) return row ?? null
    const next = row && previous !== value ? { score: publicTrackVoteScore(row.score ?? 0, previous, value), voteEpoch: epoch } : undefined
    const outcome = await commitTrackVote(container, userId, trackId, { vote, value, epoch, row, next })
    if (outcome !== undefined) return outcome
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Track votes changed. Please retry.')
}

async function readVotePublication(container: Container, trackId: string): Promise<VotePublication | undefined> {
  const result = await withCosmosRetry(() => container.items.query<VotePublication>({
    query: `SELECT ${publicTrackFields},c._etag FROM c WHERE c.id = @id`,
    parameters: [{ name: '@id', value: 'published' }],
  }, { partitionKey: trackId, maxItemCount: 1 }).fetchAll())
  const row = result.resources[0]
  if (row && (row.kind !== 'public-track' || row.trackId !== trackId || !row._etag)) throw new Error('Invalid published track.')
  return row
}

async function validateVoteTarget(row: PublicTrackMetadata | undefined, userId: string, target?: PublicVoteTarget): Promise<void> {
  if (!target) return
  if (!row || row.moderated || !await target.visible(row)) throw new HttpError(HTTP_STATUS.notFound, 'Public track not found.')
  if (row.userId === userId) throw new HttpError(HTTP_STATUS.forbidden, 'You cannot vote for your own track.')
  if (row.revision !== target.revision) throw new HttpError(HTTP_STATUS.conflict, 'Track was updated. Refresh the market.')
}

interface VoteCommit {
  vote: PublicVoteRow | null
  value: PublicTrackVote
  epoch: string
  row: VotePublication | undefined
  next: VoteScoreUpdate | undefined
}
async function commitTrackVote(container: Container, userId: string, trackId: string,
  { vote, value, epoch, row, next }: VoteCommit): Promise<PublicTrackMetadata | null | undefined> {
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

function publicationVoteOperation({ score, voteEpoch }: VoteScoreUpdate, etag: string | undefined): PatchOperationInput {
  if (!etag) throw new Error('Invalid published track.')
  return { operationType: 'Patch', id: 'published', ifMatch: etag, resourceBody: { operations: [
    { op: 'set', path: '/score', value: score },
    { op: 'set', path: '/voteEpoch', value: voteEpoch },
  ] } }
}

const FIRST_REDIRECT_STATUS = 300

async function applyTrackVoteBatch(container: Container, trackId: string, operation: NonNullable<ReturnType<typeof voteOperation>>,
  row: VotePublication | undefined, next: VoteScoreUpdate | undefined): Promise<PublicTrackMetadata | null | undefined> {
  const etag = row?._etag
  const operations = [operation, ...(next ? [publicationVoteOperation(next, etag)] : [])]
  const result = await container.items.batch(operations, trackId, { contentResponseOnWriteEnabled: false })
  const statuses = result.result?.map(item => item.statusCode) ?? []
  if (statuses.length === operations.length && statuses.every(code => code >= HTTP_STATUS.ok && code < FIRST_REDIRECT_STATUS)) return row ? { ...row, ...next } : null
  if (statuses.some(code => code === HTTP_STATUS.notFound || code === HTTP_STATUS.conflict || code === HTTP_STATUS.preconditionFailed)) return undefined
  throw new Error(`Public vote transaction failed: ${statuses.join(',')}`)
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

const publicTrackFields = 'c.id,c.trackId,c.userId,c.kind,c.revision,c.name,c.author,c.authorVerified,c.publishedAt,c.localTrackId,c.score,c.voteEpoch,c.preview,c.shortCode,c.ghostTime,c.routeKind,c.drift,c.tags,c.discoveryVersion,c.moderated'
const catalogProjection = `SELECT ${publicTrackFields} FROM c WHERE c.kind = @kind AND (NOT IS_DEFINED(c.moderated) OR c.moderated = false)`
const topPhases = [
  ' AND c.score > 0 ORDER BY c.score DESC',
  ' AND (NOT IS_DEFINED(c.score) OR c.score = 0) ORDER BY c.publishedAt DESC',
  ' AND c.score < 0 ORDER BY c.score DESC',
] as const
/** Legacy listings without score are neutral, not lower than downvoted tracks.
 * Three indexed ranges keep Top global without scanning or downloading payloads. */
export async function listPublicTrackRows(container: Container, cursor: string | undefined, sort: PublicTrackSort, search = '', filters: PublicTrackFilters = {}): Promise<{ rows: readonly PublicTrackMetadata[]; cursor?: string }> {
  const normalizedSearch = normalizeCatalogSearch(search)
  const initial = parseCatalogCursor(cursor, sort, normalizedSearch, filters)
  let phase = initial.phase
  let token = initial.token
  for (; phase < (sort === 'top' ? topPhases.length : 1); phase++) {
    const page = await fetchCatalogPage(container, sort, normalizedSearch, { phase, token, filters })
    if (sort === 'new') return { rows: page.rows, ...(page.token ? { cursor: makeCatalogCursor(sort, normalizedSearch, filters, 0, page.token) } : {}) }
    if (page.token) return { rows: page.rows, cursor: makeCatalogCursor(sort, normalizedSearch, filters, phase, page.token) }
    if (page.rows.length) return { rows: page.rows, ...(phase + 1 < topPhases.length ? { cursor: makeCatalogCursor(sort, normalizedSearch, filters, phase + 1) } : {}) }
    token = undefined
  }
  return { rows: [] }
}

function normalizeCatalogSearch(search: string): string {
  const value = search.trim()
  const code = value.startsWith('#') ? value.slice(1) : value
  return /^[0-9a-zA-Z]{5}$/.test(code) ? code.toUpperCase() : value
}
function filterScope(sort: PublicTrackSort, search: string, filters: PublicTrackFilters): string {
  const creator = filters.creatorOwner ? [digest(JSON.stringify(['creator-catalog-v1', filters.creatorOwner]))] : []
  const discipline = filters.kind && filters.kind !== 'race' ? [{ kind: filters.kind }] : []
  return JSON.stringify([sort, search, filters.environment ?? '', filters.duration ?? '', [...(filters.tags ?? [])].sort(), ...creator, ...discipline])
}
function makeCatalogCursor(sort: PublicTrackSort, search: string, filters: PublicTrackFilters, phase: number, token?: string): string {
  return JSON.stringify({ version: 1, scope: filterScope(sort, search, filters), phase, ...(token ? { token } : {}) })
}
type RawCatalogCursor = { version?: unknown; scope?: unknown; phase?: unknown; token?: unknown }
function validCursorPosition(value: RawCatalogCursor, limit: number): value is RawCatalogCursor & { phase: number; token?: string } {
  return typeof value.phase === 'number' && Number.isInteger(value.phase) && value.phase >= 0 && value.phase < limit &&
    (value.token === undefined || typeof value.token === 'string')
}
function cursorPosition(value: { phase: number; token?: string }): { phase: number; token?: string } {
  return { phase: value.phase, ...(typeof value.token === 'string' ? { token: value.token } : {}) }
}
function parseCatalogCursor(cursor: string | undefined, sort: PublicTrackSort, search: string,
  filters: PublicTrackFilters): { phase: number; token?: string } {
  if (!cursor) return { phase: 0 }
  let value: RawCatalogCursor
  try { value = JSON.parse(cursor) } catch { value = {} }
  if (value.version === 1) {
    if (value.scope !== filterScope(sort, search, filters) || !validCursorPosition(value, sort === 'top' ? topPhases.length : 1))
      throw new HttpError(HTTP_STATUS.badRequest, 'Marketplace filters changed. Start a new page sequence.')
    return cursorPosition(value)
  }
  return parseLegacyCatalogCursor(value, cursor, sort, search, filters)
}

function parseLegacyCatalogCursor(value: RawCatalogCursor, cursor: string, sort: PublicTrackSort, search: string,
  filters: PublicTrackFilters): { phase: number; token?: string } {
  if (filters.creatorOwner || filters.kind === 'drift' || filters.kind === 'all') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid marketplace cursor scope.')
  if (sort === 'top' && validCursorPosition(value, topPhases.length)) return cursorPosition(value)
  if (search || filters.environment || filters.duration || filters.tags?.length) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid marketplace cursor.')
  return { phase: 0, token: cursor }
}

const durationPredicates = {
  short: ' AND c.ghostTime > 0 AND c.ghostTime < 60',
  medium: ' AND c.ghostTime >= 60 AND c.ghostTime <= 180',
  long: ' AND c.ghostTime > 180',
} as const

async function fetchCatalogPage(container: Container, sort: PublicTrackSort, search: string,
  { phase, token, filters = {} }: { phase: number; token?: string | undefined; filters?: PublicTrackFilters }): Promise<{ rows: PublicTrackMetadata[]; token?: string }> {
  const suffix = sort === 'top' ? topPhases[phase] : ' ORDER BY c.publishedAt DESC'
  const iterator = container.items.query<PublicTrackMetadata>(catalogQuery(search, filters, suffix),
    { maxItemCount: 25, ...(token ? { continuationToken: token } : {}) })
  const page = await fetchResumablePage(iterator)
  const rows = page.resources ?? []
  if (!Array.isArray(rows)) throw new Error('Invalid Cosmos catalog page.')
  return { rows, ...(page.continuationToken ? { token: page.continuationToken } : {}) }
}

function catalogQuery(search: string, filters: PublicTrackFilters, suffix?: string) {
  const predicates = [
    filters.kind === 'drift' ? ' AND IS_DEFINED(c.drift)' : filters.kind === 'all' ? '' : ' AND NOT IS_DEFINED(c.drift)',
    ...(filters.creatorOwner ? [' AND c.userId = @creatorOwner'] : []),
    ...(filters.environment ? [' AND c.preview.environmentId = @environment'] : []),
    ...(filters.duration ? [durationPredicates[filters.duration]] : []),
    ...(filters.tags ?? []).map((_, index) => ` AND ARRAY_CONTAINS(c.tags, @tag${index})`),
  ].join('')
  const code = isShortCode(search) ? search : undefined
  const searchPredicate = search ? ` AND ((CONTAINS(c.name, @search, true) OR CONTAINS(c.author, @search, true))${code ? ' OR c.shortCode = @code' : ''})` : ''
  const lookup = { search, code, environment: filters.environment, creatorOwner: filters.creatorOwner }
  return {
    query: catalogProjection + searchPredicate + predicates + (suffix ?? ''),
    parameters: [{ name: '@kind', value: 'public-track' },
      ...Object.entries(lookup).flatMap(([key, value]) => value ? [{ name: `@${key}`, value }] : []),
      ...(filters.tags ?? []).map((tag, index) => ({ name: `@tag${index}`, value: tag }))],
  }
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

