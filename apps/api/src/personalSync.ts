import { createSyncStore, currentSyncDocument, projection, metadata, kinds, type Kind, type SyncStore, type SyncRow, type SyncDocument } from './personalSyncStore.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, response } from './http.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isPreconditionFailedError } from './cosmosErrors.js'
import { decodeContent } from './compressedContent.js'
import { digest, isDigest } from './trackBackup.js'
import { readReceivedReplay } from './receivedReplay.js'
import { withCosmosRetry } from './cosmosErrors.js'

async function readSaveBody(request: HttpRequest, maximum: number): Promise<{ key: string; content: string; baseHash?: string | null }> {
  const raw = await request.text()
  if (Buffer.byteLength(raw) > maximum * 6 + 4096) throw new HttpError(413, 'Sync request too large.')
  let body: { key?: unknown; content?: unknown; baseHash?: unknown }
  try { body = JSON.parse(raw) } catch { throw new HttpError(400, 'Invalid sync JSON.') }
  if (!body || typeof body.key !== 'string' || !body.key || body.key.length > 512 ||
      typeof body.content !== 'string' || !body.content ||
      (body.baseHash !== undefined && body.baseHash !== null && !isDigest(body.baseHash))) throw new HttpError(400, 'Invalid sync item.')
  if (Buffer.byteLength(body.content) > maximum) throw new HttpError(413, 'Sync item too large.')
  try { JSON.parse(body.content) } catch { throw new HttpError(400, 'Invalid sync content.') }
  return { key: body.key, content: body.content, ...(body.baseHash === undefined ? {} : { baseHash: body.baseHash as string | null }) }
}

async function findVersion(store: SyncStore, id: string, key: string | null) {
  const { read, readCurrent, latestLegacy, container, scope, filter, partition, userId, kind } = store
  if (!isDigest(id)) throw new HttpError(400, 'Invalid sync ID.')
  // New clients already know the logical key from the metadata listing.
  if (key !== null) {
    if (!key || key.length > 512) throw new HttpError(400, 'Invalid sync key.')
    const current = await readCurrent(key)
    if (current) return current // The caller still verifies the exact requested version.
  }
  // Public IDs remain version-specific for old APK checkpoints; the physical Cosmos ID stays fixed.
  let row = await read(id)
  if (row) {
    const info = metadata(row, userId, kind)
    const latest = await readCurrent(row.key) ?? await latestLegacy(row.key)
    if (!latest || metadata(latest, userId, kind).id !== info.id || info.id !== id) throw new HttpError(404, 'Sync version changed; retry synchronization.')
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

async function getItem(store: SyncStore, id: string, key: string | null, origin: string | undefined) {
  const { userId, kind, maximum } = store
  const row = await findVersion(store, id, key)
  if (!row || row.retirement) throw new HttpError(404, 'Sync item not found.')
  const info = metadata(row, userId, kind)
  if (info.id !== id || (key !== null && info.key !== key)) throw new HttpError(404, 'Sync version changed; retry synchronization.')
  const content = decodeContent(row.payload, maximum)
  if (digest(content) !== info.hash) throw new Error('Corrupted sync item.')
  return response(200, { ...info, content }, origin)
}

interface ListingCursor { readonly currentAfter: string | null; readonly legacyAfter: string | null }
const encodeListingCursor = (cursor: ListingCursor) => cursor.currentAfter === cursor.legacyAfter
  ? `latest:${cursor.currentAfter}`
  : `sync2:${Buffer.from(JSON.stringify(cursor)).toString('base64url')}`

function decodeListingCursor(value: string | null): ListingCursor | null {
  if (!value) return null
  if (value.startsWith('latest:')) {
    const key = value.slice(7)
    if (!key || key.length > 512) throw new HttpError(400, 'Invalid sync cursor; restart synchronization.')
    return { currentAfter: key, legacyAfter: key }
  }
  if (!value.startsWith('sync2:') || value.length > 1400) throw new HttpError(400, 'Invalid sync cursor; restart synchronization.')
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value.slice(6))) throw new Error('Invalid cursor')
    const parsed: unknown = JSON.parse(Buffer.from(value.slice(6), 'base64url').toString())
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid cursor')
    const cursor = parsed as Partial<ListingCursor>
    const validKey = (key: unknown) => key === null || (typeof key === 'string' && key.length > 0 && key.length <= 512)
    if (!validKey(cursor.currentAfter) || !validKey(cursor.legacyAfter)) throw new Error('Invalid cursor')
    return { currentAfter: cursor.currentAfter ?? null, legacyAfter: cursor.legacyAfter ?? null }
  } catch {
    throw new HttpError(400, 'Invalid sync cursor; restart synchronization.')
  }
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

async function mergeListingFeeds(
  store: SyncStore,
  { current, legacy }: { current: readonly SyncRow[]; legacy: readonly string[] },
  parsedCursor: ListingCursor,
  pageSize: number,
  recordQuery: (charge: number | undefined, rows: number) => void,
) {
  const { userId, kind } = store
  let currentIndex = 0, legacyIndex = 0
  let legacyLookups = 0
  let currentAfter = parsedCursor.currentAfter, legacyAfter = parsedCursor.legacyAfter
  const rows: SyncRow[] = []
  // Both ordered feeds advance through the same global keyset. At each merge
  // step every candidate at or before the selected key has been consumed or
  // rejected, so the legacy cursor remains valid and no rejected key repeats.
  while (rows.length < pageSize && (currentIndex < current.length || legacyIndex < legacy.length)) {
    const currentRow = current[currentIndex]
    const legacyKey = legacy[legacyIndex]
    if (legacyKey !== undefined && (typeof legacyKey !== 'string' || !legacyKey || legacyKey.length > 512)) throw new Error('Invalid legacy sync key.')
    if (currentRow && (legacyKey === undefined || currentRow.key <= legacyKey)) {
      metadata(currentRow, userId, kind)
      rows.push(currentRow)
      currentAfter = legacyAfter = currentRow.key
      currentIndex++
      if (legacyKey === currentRow.key) legacyIndex++
      continue
    }
    if (legacyKey !== undefined) {
      legacyLookups++
      const row = await latestLegacy(store, legacyKey, recordQuery)
      if (row) rows.push(row)
      currentAfter = legacyAfter = legacyKey
      legacyIndex++
    }
  }
  const more = currentIndex < current.length || legacyIndex < legacy.length ||
    current.length === pageSize + 1 || legacy.length === pageSize + 1
  return { rows, more, currentAfter, legacyAfter, legacyLookups }
}

async function listItems(store: SyncStore, cursor: string | null, origin: string | undefined, pageSize: number, context: InvocationContext) {
  const { container, scope, filter, partition, userId, kind } = store
  const parsedCursor = decodeListingCursor(cursor) ?? { currentAfter: null, legacyAfter: null }
  let requestCharge: number | null = 0
  let queryCount = 0
  let retrievedRows = 0
  const recordQuery = (charge: number | undefined, rows: number) => {
    queryCount++
    retrievedRows += rows
    requestCharge = requestCharge !== null && Number.isFinite(charge) ? requestCharge + (charge ?? 0) : null
  }
  const feed = async <T>(schema: 'current' | 'legacy', after: string | null) => {
    const predicate = schema === 'current' ? ' AND c.schemaVersion = 2' : ' AND NOT IS_DEFINED(c.schemaVersion)'
    const projectionSql = schema === 'current' ? `TOP ${pageSize + 1} ${projection}` : `DISTINCT TOP ${pageSize + 1} VALUE c.key`
    const result = await withCosmosRetry(() => container.items.query<T>({
      query: `SELECT ${projectionSql}${filter}${predicate}${after ? ' AND c.key > @after' : ''} ORDER BY c.key ASC`,
      parameters: [...scope, ...(after ? [{ name: '@after', value: after }] : [])],
    }, { partitionKey: partition }).fetchAll())
    recordQuery(result.requestCharge, result.resources.length)
    return result.resources
  }
  const started = performance.now()
  const [current, legacy] = await Promise.all([
    feed<SyncRow>('current', parsedCursor.currentAfter),
    feed<string>('legacy', parsedCursor.legacyAfter),
  ])
  const { rows, more, currentAfter, legacyAfter, legacyLookups } = await mergeListingFeeds(
    store, { current, legacy }, parsedCursor, pageSize, recordQuery,
  )
  const items = rows.filter(row => !row.retirement).map(row => metadata(row, userId, kind))
  const retirements = rows.flatMap(row => row.retirement ? [{ key: row.key, retirement: row.retirement, sourceHash: row.retiredSourceHash,
    ...(row.retirementMigrated ? { migrated: true, ...(row.retirementReplay ? { replay: row.retirementReplay } : {}) } : {}) }] : [])
  context.log?.('Personal sync listing metrics', { kind, pageSize, currentCandidates: current.length, legacyKeys: legacy.length,
    legacyLookups, retrievedRows, returnedKeys: rows.length,
    queryCount, requestCharge, durationMs: Math.round(performance.now() - started) })
  return response(200, { items, ...(retirements.length ? { retirements } : {}),
    ...(more ? { cursor: encodeListingCursor({ currentAfter, legacyAfter }) } : {}) }, origin)
}

function validateSyncWrite(current: SyncDocument | null, previous: SyncRow | undefined,
  baseHash: string | null | undefined, hash: string) {
  // A current row may have appeared between the point read and legacy query.
  const changed = baseHash !== undefined && baseHash !== (previous?.hash ?? null) && previous?.hash !== hash
  if (changed || (!current && previous?.schemaVersion === 2)) {
    throw new HttpError(409, 'Cloud snapshot changed; synchronize before saving.')
  }
}

/** A legacy challenge's signed replay must survive until the operator archives
 * the complete snapshot. Even a legacy APK cannot replace it in place. */
function protectLegacyChallenge(current: SyncDocument | null, maximum: number): void {
  if (!current) return
  const content: unknown = JSON.parse(decodeContent(current.payload, maximum))
  if (content && typeof content === 'object' && Object.hasOwn(content, 'inboxChallengeOrigin')) {
    throw new HttpError(409, 'Legacy challenge is preserved until database migration.')
  }
}

async function protectPreviousTrack(store: SyncStore, current: SyncDocument | null, previous: SyncRow | undefined, hash: string): Promise<void> {
  if (store.kind !== 'track' || !previous || previous.hash === hash) return
  const source = current ?? await store.read(previous.id)
  if (!source) throw new HttpError(409, 'Previous cloud track changed; synchronize again.')
  protectLegacyChallenge(source, store.maximum)
}

async function saveItem(store: SyncStore, request: HttpRequest, origin: string | undefined) {
  const { maximum, kind, readCurrent, latestLegacy, userId, partition, container } = store
  const body = await readSaveBody(request, maximum)
  const key = body.key
  const hash = digest(body.content)
  const current = await readCurrent(key)
  if (current?.retirement) throw new HttpError(409, 'Track ID retired; synchronize using an updated game.')
  if (current?.hash === hash) return response(200, metadata(current, userId, kind), origin)
  const previous = current ?? await latestLegacy(key)
  validateSyncWrite(current, previous, body.baseHash, hash)
  await protectPreviousTrack(store, current, previous, hash)
  const etag = current?._etag
  if (current && !etag) throw new Error('Current sync document has no ETag.')
  const document = currentSyncDocument(store, key, body.content, hash, previous)
  try {
    if (etag) await withCosmosRetry(() => container.item(document.id, partition).replace(document, {
      accessCondition: { type: 'IfMatch', condition: etag },
    }))
    else await withCosmosRetry(() => container.items.create(document))
  } catch (error) {
    if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
    const committed = await readCurrent(key)
    if (committed?.hash === hash) return response(200, metadata(committed, userId, kind), origin)
    throw new HttpError(409, 'Cloud snapshot changed; synchronize before saving.')
  }
  return response(200, metadata(document, userId, kind), origin)
}


export async function personalSyncHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(503, { error: 'Cloud service temporarily unavailable.' }, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    const rawKind = request.query.get('kind')
    if (!rawKind || !Object.hasOwn(kinds, rawKind)) throw new HttpError(400, 'Invalid sync kind.')
    const kind = rawKind as Kind
    const store = createSyncStore(cosmosContainer(config, kinds[kind][0]), userId, kind)
    if (request.method === 'GET') {
      if (kind === 'track' && request.query.get('action') === 'received-challenge') {
        const replay = await readReceivedReplay(store, request.query.get('key') ?? '')
        return response(200, replay, origin)
      }
      if (request.query.has('action')) throw new HttpError(400, 'Unknown private sync action.')
      const id = request.query.get('id')
      return await (id ? getItem(store, id, request.query.get('key'), origin)
        : listItems(store, request.query.get('cursor'), origin, request.query.get('pageSize') === '100' ? 100 : 25, context))
    }
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const action = request.query.get('action')
    if (action !== null) throw new HttpError(400, 'Unknown private sync action.')
    return await saveItem(store, request, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Private synchronization failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Private synchronization unavailable.' }, origin)
  }
}
app.http('trackForgePersonalSync', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/personal-sync', handler: personalSyncHandler })
