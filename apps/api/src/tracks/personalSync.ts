import { readBoundedText } from '../http/boundedBody.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createSyncStore, currentSyncDocument, projection, metadata, kinds, type Kind, type SyncStore, type SyncRow, type SyncDocument } from './personalSyncStore.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isPreconditionFailedError } from '../infrastructure/cosmosErrors.js'
import { decodeContent } from '../infrastructure/compressedContent.js'
import { digest, isDigest } from './trackBackup.js'
import { readReceivedReplay } from '../verification/receivedReplay.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { hasStoredDriftRoad, isStoredDriftCourse } from '../../../../src/domain/track/splitStorage.js'

const MAX_JSON_ESCAPE_BYTES = 6
const SYNC_ENVELOPE_BYTES = 4096
const MAX_SYNC_KEY_CHARS = 512
const LISTING_CURSOR_PREFIX = 'latest:'
const SYNC_SCHEMA_VERSION = 2
const DEFAULT_PAGE_SIZE = 25
const LARGE_PAGE_SIZE = 100

type SyncSaveBody = { key: string; content: string; payload: unknown; driftRequest: boolean; baseHash?: string | null }
type SyncSaveWire = { key?: unknown; content?: unknown; driftContent?: unknown; baseHash?: unknown }

async function readSaveBody(request: HttpRequest, maximum: number): Promise<SyncSaveBody> {
  const maxBytes = maximum * MAX_JSON_ESCAPE_BYTES + SYNC_ENVELOPE_BYTES
  const raw = await readBoundedText(request, { maxBytes }, 'Sync request too large.')
  let body: SyncSaveWire
  try { body = JSON.parse(raw) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync JSON.') }
  return decodeSyncSaveBody(body, maximum)
}

function decodeSyncSaveBody(body: SyncSaveWire, maximum: number): SyncSaveBody {
  if (!body || typeof body.key !== 'string' || !body.key || body.key.length > MAX_SYNC_KEY_CHARS ||
      (body.baseHash !== undefined && body.baseHash !== null && !isDigest(body.baseHash))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync item.')
  return { key: body.key, ...readSyncPayload(body, maximum),
    ...(body.baseHash === undefined ? {} : { baseHash: body.baseHash }) }
}

function readSyncPayload({ content: legacyContent, driftContent }: SyncSaveWire, maximum: number) {
  const driftRequest = driftContent !== undefined
  const content = driftRequest ? driftContent : legacyContent
  if (typeof content !== 'string' || !content || (driftRequest && legacyContent !== undefined)) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync item.')
  }
  if (Buffer.byteLength(content) > maximum) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Sync item too large.')
  let payload: unknown
  try { payload = JSON.parse(content) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync content.') }
  return { content, payload, driftRequest }
}

async function findVersion(store: SyncStore, id: string, key: string | null) {
  const { read, readCurrent, latestLegacy, container, scope, filter, partition, userId, kind } = store
  if (!isDigest(id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync ID.')
  // New clients already know the logical key from the metadata listing.
  if (key !== null) {
    if (!key || key.length > MAX_SYNC_KEY_CHARS) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync key.')
    const current = await readCurrent(key)
    if (current) return current // The caller still verifies the exact requested version.
  }
  // Public IDs remain version-specific for old APK checkpoints; the physical Cosmos ID stays fixed.
  let row = await read(id)
  if (row) {
    const info = metadata(row, userId, kind)
    const latest = await readCurrent(row.key) ?? await latestLegacy(row.key)
    if (!latest || metadata(latest, userId, kind).id !== info.id || info.id !== id) throw new HttpError(HTTP_STATUS.notFound, 'Sync version changed; retry synchronization.')
  } else {
    const result = await container.items.query<{ id: string }>({
      query: `SELECT TOP 1 c.id${filter} AND c.schemaVersion = 2 AND c.versionId = @id`,
      parameters: [...scope, { name: '@id', value: id }],
    }, { partitionKey: partition }).fetchAll()
    const match = result.resources[0]
    if (match) row = await read(match.id)
  }
  return row
}

export async function readPersonalSyncItem(store: SyncStore, id: string, key: string | null) {
  const { userId, kind, maximum } = store
  const row = await findVersion(store, id, key)
  if (!row || row.retirement || (row.drift && !store.driftTrackSync)) throw new HttpError(HTTP_STATUS.notFound, 'Sync item not found.')
  const info = metadata(row, userId, kind)
  if (info.id !== id || (key !== null && info.key !== key)) throw new HttpError(HTTP_STATUS.notFound, 'Sync version changed; retry synchronization.')
  const content = decodeContent(row.payload, maximum)
  if (digest(content) !== info.hash) throw new Error('Corrupted sync item.')
  return { ...info, content }
}

const encodeListingCursor = (key: string) => LISTING_CURSOR_PREFIX + key

function decodeListingCursor(value: string | null): string | null {
  if (!value) return null
  const key = value.startsWith(LISTING_CURSOR_PREFIX) ? value.slice(LISTING_CURSOR_PREFIX.length) : ''
  if (!key || key.length > MAX_SYNC_KEY_CHARS) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync cursor; restart synchronization.')
  return key
}

async function latestLegacy(store: SyncStore, key: string, recordQuery: (charge: number | undefined, rows: number) => void): Promise<SyncRow | undefined> {
  const { container, scope, filter, partition, userId, kind } = store
  const params = [...scope, { name: '@key', value: key }]
  const candidates = await withCosmosRetry(() => container.items.query<SyncRow>({
    query: `SELECT TOP 2 ${projection}${filter} AND c.key = @key AND NOT IS_DEFINED(c.schemaVersion) ORDER BY c.createdAt DESC`,
    parameters: params,
  }, { partitionKey: partition }).fetchAll())
  recordQuery(candidates.requestCharge, candidates.resources.length)
  const first = candidates.resources[0]
  if (!first) return undefined
  let row = first
  if (candidates.resources[1]?.createdAt === first.createdAt) {
    const tied = await withCosmosRetry(() => container.items.query<SyncRow>({
      query: `SELECT TOP 1 ${projection}${filter} AND c.key = @key AND c.createdAt = @createdAt AND NOT IS_DEFINED(c.schemaVersion) ORDER BY c.id DESC`,
      parameters: [...params, { name: '@createdAt', value: first.createdAt }],
    }, { partitionKey: partition }).fetchAll())
    recordQuery(tied.requestCharge, tied.resources.length)
    row = tied.resources[0] ?? first
  }
  if (row) metadata(row, userId, kind)
  return row
}

interface ListingMetrics { requestCharge: number | null; queryCount: number; retrievedRows: number }
interface ListingFeed<T> { readonly rows: readonly T[]; readonly more: boolean }
type ListingFeedKind = 'current' | 'legacy'
interface ListingMergeInput {
  readonly store: SyncStore
  readonly current: ListingFeed<SyncRow>
  readonly legacy: ListingFeed<string>
  readonly after: string | null
  readonly userId: string
  readonly kind: Kind
  readonly pageSize: number
  readonly recordQuery: (charge: number | undefined, rows: number) => void
}

function recordListingQuery(metrics: ListingMetrics, charge: number | undefined, rows: number): void {
  metrics.queryCount++
  metrics.retrievedRows += rows
  metrics.requestCharge = metrics.requestCharge !== null && Number.isFinite(charge)
    ? metrics.requestCharge + (charge ?? 0) : null
}

async function readListingFeed<T>(store: SyncStore, kind: ListingFeedKind, after: string | null,
  pageSize: number, metrics: ListingMetrics): Promise<ListingFeed<T>> {
  const { container, scope, filter, partition } = store
  const current = kind === 'current'
  const select = current ? `TOP ${pageSize + 1} ${projection}` : 'DISTINCT VALUE c.key'
  const predicate = current ? ' AND IS_DEFINED(c.schemaVersion)' : ' AND NOT IS_DEFINED(c.schemaVersion)'
  const iterator = container.items.query<T>({
    query: `SELECT ${select}${filter}${predicate}${after ? ' AND c.key > @after' : ''} ORDER BY c.key ASC`,
    parameters: [...scope, ...(after ? [{ name: '@after', value: after }] : [])],
  }, { partitionKey: partition, maxItemCount: pageSize + 1 })
  const rows: T[] = []
  while (rows.length <= pageSize && iterator.hasMoreResults()) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    const resources = page.resources ?? []
    recordListingQuery(metrics, page.requestCharge, resources.length)
    rows.push(...resources)
  }
  return { rows, more: rows.length > pageSize || iterator.hasMoreResults() }
}

function validateLegacyKey(legacyKey: unknown): void {
  if (legacyKey !== undefined && (typeof legacyKey !== 'string' || !legacyKey || legacyKey.length > MAX_SYNC_KEY_CHARS)) throw new Error('Invalid legacy sync key.')
}

function hasMore(feed: ListingFeed<unknown>, index: number): boolean {
  return feed.more || index < feed.rows.length
}

async function mergeListingFeeds({ store, current, legacy, after, userId, kind, pageSize, recordQuery }: ListingMergeInput):
Promise<{ rows: SyncRow[]; after: string | null; more: boolean; legacyLookups: number }> {
  let currentIndex = 0, legacyIndex = 0, legacyLookups = 0
  const rows: SyncRow[] = []
  // Both ordered feeds share the keyset cursor: every candidate at or before
  // an emitted key has already been consumed or rejected in the merged order.
  while (rows.length < pageSize && (currentIndex < current.rows.length || legacyIndex < legacy.rows.length)) {
    const currentRow = current.rows[currentIndex]
    const legacyKey = legacy.rows[legacyIndex]
    validateLegacyKey(legacyKey)
    if (currentRow && (legacyKey === undefined || currentRow.key <= legacyKey)) {
      metadata(currentRow, userId, kind)
      rows.push(currentRow)
      after = currentRow.key
      currentIndex++
      if (legacyKey === currentRow.key) legacyIndex++
      continue
    }
    if (legacyKey !== undefined) {
      legacyLookups++
      const row = await latestLegacy(store, legacyKey, recordQuery)
      if (row) rows.push(row)
      after = legacyKey
      legacyIndex++
    }
  }
  return { rows, after, legacyLookups, more: hasMore(current, currentIndex) || hasMore(legacy, legacyIndex) }
}

export async function listPersonalSyncItems(store: SyncStore, cursor: string | null, pageSize: number, context: InvocationContext) {
  const { userId, kind } = store
  const after = decodeListingCursor(cursor)
  const metrics: ListingMetrics = { requestCharge: 0, queryCount: 0, retrievedRows: 0 }
  const recordQuery = (charge: number | undefined, rows: number) => recordListingQuery(metrics, charge, rows)
  const started = performance.now()
  const [current, legacy] = await Promise.all([
    readListingFeed<SyncRow>(store, 'current', after, pageSize, metrics),
    readListingFeed<string>(store, 'legacy', after, pageSize, metrics),
  ])
  const merged = await mergeListingFeeds({ store, current, legacy, after, userId, kind, pageSize, recordQuery })
  const items = merged.rows.filter(row => !row.retirement).map(row => metadata(row, userId, kind))
  const retirements = merged.rows.flatMap(row => row.retirement ? [{ key: row.key, retirement: row.retirement, sourceHash: row.retiredSourceHash,
    ...(row.retirementMigrated ? { migrated: true, ...(row.retirementReplay ? { replay: row.retirementReplay } : {}) } : {}) }] : [])
  context.log?.('Personal sync listing metrics', { kind, pageSize, currentCandidates: current.rows.length, legacyKeys: legacy.rows.length,
    legacyLookups: merged.legacyLookups, retrievedRows: metrics.retrievedRows, returnedKeys: merged.rows.length,
    queryCount: metrics.queryCount, requestCharge: metrics.requestCharge, durationMs: Math.round(performance.now() - started) })
  return { items, ...(retirements.length ? { retirements } : {}),
    ...(store.driftTrackSync ? { driftTrackSync: 1 as const } : {}),
    ...(merged.more && merged.after ? { cursor: encodeListingCursor(merged.after) } : {}) }
}

function validateSyncWrite(current: SyncDocument | null, previous: SyncRow | undefined,
  baseHash: string | null | undefined, hash: string) {
  // A current row may have appeared between the point read and legacy query.
  const changed = baseHash !== undefined && baseHash !== (previous?.hash ?? null) && previous?.hash !== hash
  if (changed || (!current && previous?.schemaVersion === SYNC_SCHEMA_VERSION)) {
    throw new HttpError(HTTP_STATUS.conflict, 'Cloud snapshot changed; synchronize before saving.')
  }
}

/** A legacy challenge's signed replay must survive until the operator archives
 * the complete snapshot. Even a legacy APK cannot replace it in place. */
function protectLegacyChallenge(current: SyncDocument | null, maximum: number): void {
  if (!current) return
  const content: unknown = JSON.parse(decodeContent(current.payload, maximum))
  if (content && typeof content === 'object' && Object.hasOwn(content, 'inboxChallengeOrigin')) {
    throw new HttpError(HTTP_STATUS.conflict, 'Legacy challenge is preserved until database migration.')
  }
}

async function protectPreviousTrack(store: SyncStore, current: SyncDocument | null, previous: SyncRow | undefined, hash: string): Promise<void> {
  if (store.kind !== 'track' || !previous || previous.hash === hash) return
  const source = current ?? await store.read(previous.id)
  if (!source) throw new HttpError(HTTP_STATUS.conflict, 'Previous cloud track changed; synchronize again.')
  protectLegacyChallenge(source, store.maximum)
}

function readDriftDiscipline(store: SyncStore, { payload, key, driftRequest }: SyncSaveBody): true | undefined {
  const driftPayload = store.kind === 'track' && payload && typeof payload === 'object' &&
    (Object.hasOwn(payload, 'drift') || hasStoredDriftRoad(payload))
  if (!driftRequest && !driftPayload) return undefined
  if (!driftRequest || !store.driftTrackSync || !isStoredDriftCourse(payload, key)) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Unsupported Drift track backup.')
  }
  return true
}

async function prepareSyncSave(store: SyncStore, request: HttpRequest) {
  const body = await readSaveBody(request, store.maximum)
  const drift = readDriftDiscipline(store, body)
  const { key, content } = body
  const hash = digest(content)
  const current = await store.readCurrent(key)
  if (current?.retirement) throw new HttpError(HTTP_STATUS.conflict, 'Track ID retired; synchronize using an updated game.')
  const previous = current ?? await store.latestLegacy(key)
  if (previous && previous.drift !== drift) throw new HttpError(HTTP_STATUS.conflict, 'Cloud track discipline changed; keep both tracks under distinct IDs.')
  validateSyncWrite(current, previous, body.baseHash, hash)
  await protectPreviousTrack(store, current, previous, hash)
  return { current, previous, key, content, hash, drift }
}

async function saveItem(store: SyncStore, request: HttpRequest, origin: string | undefined) {
  const { kind, userId } = store
  const { current, previous, key, content, hash, drift } = await prepareSyncSave(store, request)
  if (current?.hash === hash) return response(HTTP_STATUS.ok, metadata(current, userId, kind), origin)
  const document = currentSyncDocument(store, key, content, hash, { previous, drift })
  const saved = await commitSyncSave(store, document, current?._etag)
  return response(HTTP_STATUS.ok, metadata(saved, userId, kind), origin)
}

async function commitSyncSave(store: SyncStore, document: SyncDocument, etag?: string): Promise<SyncDocument> {
  const { readCurrent, partition, container } = store
  try {
    if (etag) await withCosmosRetry(() => container.item(document.id, partition).replace(document, {
      accessCondition: { type: 'IfMatch', condition: etag },
    }))
    else await withCosmosRetry(() => container.items.create(document))
  } catch (error) {
    if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
    const committed = await readCurrent(document.key)
    if (committed?.hash === document.hash && committed.drift === document.drift) return committed
    throw new HttpError(HTTP_STATUS.conflict, 'Cloud snapshot changed; synchronize before saving.')
  }
  return document
}


async function readSyncRequest(request: HttpRequest, store: SyncStore, origin: string | undefined, context: InvocationContext) {
  if (store.kind === 'track' && request.query.get('action') === 'received-challenge') {
    const replay = await readReceivedReplay(store, request.query.get('key') ?? '')
    return response(HTTP_STATUS.ok, replay, origin)
  }
  if (request.query.has('action')) throw new HttpError(HTTP_STATUS.badRequest, 'Unknown private sync action.')
  const id = request.query.get('id')
  const result = id ? await readPersonalSyncItem(store, id, request.query.get('key'))
    : await listPersonalSyncItems(store, request.query.get('cursor'), request.query.get('pageSize') === String(LARGE_PAGE_SIZE) ? LARGE_PAGE_SIZE : DEFAULT_PAGE_SIZE, context)
  return response(HTTP_STATUS.ok, result, origin)
}

export async function personalSyncHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    const rawKind = request.query.get('kind')
    if (!rawKind || !Object.hasOwn(kinds, rawKind)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid sync kind.')
    const kind = rawKind as Kind
    const driftTrackSync = kind === 'track' && request.query.get('driftTrackSync') === '1'
    const store = createSyncStore(cosmosContainer(config, kinds[kind][0]), userId, kind, driftTrackSync)
    if (request.method === 'GET') {
      return await readSyncRequest(request, store, origin, context)
    }
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const action = request.query.get('action')
    if (action !== null) throw new HttpError(HTTP_STATUS.badRequest, 'Unknown private sync action.')
    return await saveItem(store, request, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Private synchronization failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Private synchronization unavailable.' }, origin)
  }
}
registerHttp('trackForgePersonalSync', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/personal-sync', handler: personalSyncHandler })
