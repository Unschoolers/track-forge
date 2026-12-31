import type { InvocationContext } from '@azure/functions'
import type { ApiConfig } from '../../infrastructure/config.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import { configuredAdminOwner } from '../adminIdentity.js'
import { requireAccountNotDeleting } from '../../account/accountDeletionStore.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { TrackMarketplace, cosmosTrackMarketplace } from '../../marketplace/trackMarketplace.js'
import { cosmosPublicContentSafety } from '../../moderation/publicContentSafety.js'
import { readMarketplaceCursor } from '../../marketplace/marketplaceCursor.js'
import { createSyncStore, type SyncStore } from '../../tracks/personalSyncStore.js'
import { listPersonalSyncItems, readPersonalSyncItem } from '../../tracks/personalSync.js'
import { preparePublishedDrift, prepareOwnedCupTrack, validatePublication } from '../../tracks/publicationValidation.js'
import { isDigest } from '../../tracks/trackBackup.js'
import { MAX_CUP_DRAFT_BYTES } from './adminCupDrafts.js'

// Ordinary sync has no searchable name/thumbnail projection. Bound the
// number of owned payloads inspected per page; never scan another account.
const OWNED_PAGE_SIZE = 10
type CatalogBody = Record<string, unknown>

async function ownedTrack(store: SyncStore, id: string, key: string) {
  const row = await readPersonalSyncItem(store, id, key)
  const track = await prepareOwnedCupTrack(row.content, key)
  return track && { id: row.id, key, author: 'You', ...track }
}

// A track can be replaced or retired between the metadata page and its read.
async function listedOwnedTrack(store: SyncStore, id: string, key: string) {
  try { return await ownedTrack(store, id, key) }
  catch (error) {
    if (error instanceof HttpError && error.status === HTTP_STATUS.notFound) return undefined
    throw error
  }
}

function filterKind(body: CatalogBody) {
  if (body.kind === 'all' || body.kind === 'drift') return body.kind
  return 'race'
}

function matchesKind(body: CatalogBody, drift: unknown) {
  const kind = filterKind(body)
  return kind === 'all' || (kind === 'drift') === Boolean(drift)
}

async function listOwned(store: SyncStore, body: CatalogBody, context: InvocationContext) {
  const page = await listPersonalSyncItems(store, readMarketplaceCursor(body.cursor) ?? null, OWNED_PAGE_SIZE, context)
  const query = typeof body.q === 'string' ? body.q.trim().toLowerCase().slice(0, 128) : ''
  const items = []
  for (const row of page.items) {
    const track = await listedOwnedTrack(store, row.id, row.key)
    if (!track?.name.toLowerCase().includes(query)) continue
    if (!matchesKind(body, track.drift) || !fitsDraftSize(track.content)) continue
    const { content: _content, ...metadata } = track
    items.push(metadata)
  }
  return { items, ...(page.cursor ? { cursor: page.cursor } : {}) }
}

function fitsDraftSize(content: string) {
  return Buffer.byteLength(content, 'utf8') <= MAX_CUP_DRAFT_BYTES
}

function requireDraftSize(content: string) {
  if (!fitsDraftSize(content))
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'This track exceeds the Cup draft size limit.')
}

async function selectOwned(store: SyncStore, body: CatalogBody) {
  if (!isDigest(body.id) || typeof body.key !== 'string' || !body.key || body.key.length > 512)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid private track selection.')
  const track = await ownedTrack(store, body.id, body.key)
  if (!track || !matchesKind(body, track.drift)) throw new HttpError(HTTP_STATUS.notFound, 'This course is unavailable in My Tracks.')
  requireDraftSize(track.content)
  return track
}

async function communityTracks(config: ApiConfig, owner: string, body: CatalogBody) {
  const market = new TrackMarketplace(cosmosTrackMarketplace(config), undefined, cosmosPublicContentSafety(config))
  if (body.action === 'track-list') {
    const query = typeof body.q === 'string' ? body.q.trim().slice(0, 128) : ''
    const page = await market.list(owner, readMarketplaceCursor(body.cursor), body.sort === 'top' ? 'top' : 'new', query, { kind: filterKind(body) })
    return { items: page.items.map(row => ({ id: row.trackId, key: row.revision, name: row.name,
      author: row.author, preview: row.preview, ...(row.drift ? { drift: row.drift } : {}) })), ...(page.cursor ? { cursor: page.cursor } : {}) }
  }
  if (!isDigest(body.id) || !isDigest(body.key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid community track selection.')
  // This service rechecks visibility, suspension, revision and content hash.
  if (body.kind === 'drift') {
    const row = await market.cupRevision(owner, body.id, body.key, 'drift')
    const track = await preparePublishedDrift(row.content)
    if (!track) throw new HttpError(HTTP_STATUS.badRequest, 'Choose a valid Drift track with at most five laps.')
    requireDraftSize(track.content)
    return { id: body.id, key: body.key, author: 'Published', ...track }
  }
  const row = await market.rankedRevision(owner, body.id, body.key)
  requireDraftSize(row.content)
  const validation = await validatePublication(row.content)
  if (!validation.valid) throw new HttpError(HTTP_STATUS.badRequest, validation.reason)
  return { id: body.id, key: body.key, content: row.content, name: validation.name,
    author: validation.track.creator?.name ?? 'Community creator', preview: validation.preview }
}

/** Called only after the existing Cup Studio owner authentication. */
export async function cupTrackCatalog(config: ApiConfig, body: CatalogBody, context: InvocationContext) {
  const owner = configuredAdminOwner().subject
  await requireAccountNotDeleting(config, owner)
  if (body.source === 'community') return communityTracks(config, owner, body)
  if (body.source !== 'mine') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track source.')
  const store = createSyncStore(cosmosContainer(config, 'tracks'), owner, 'track', filterKind(body) !== 'race')
  return body.action === 'track-list' ? listOwned(store, body, context) : selectOwned(store, body)
}
