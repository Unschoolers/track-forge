import { createSyncStore, currentSyncDocument, projection, metadata, newer, kinds, type Kind, type SyncStore, type SyncRow, type SyncDocument } from './personalSyncStore.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, response } from './http.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isPreconditionFailedError } from './cosmosErrors.js'
import { decodeContent } from './compressedContent.js'
import { digest, isDigest } from './trackBackup.js'
import { recoverInboxRetirementArchive } from './inboxRetirementArchive.js'
import { readReceivedReplay } from './receivedReplay.js'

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

async function listItems(store: SyncStore, cursor: string | null, origin: string | undefined, pageSize: number, context: InvocationContext) {
  const { container, scope, filter, partition, userId, kind } = store
  if (cursor && (!cursor.startsWith('latest:') || cursor.length > 519 || cursor.length === 7)) throw new HttpError(400, 'Invalid sync cursor; restart synchronization.')
  // Order by key so all versions of a key are contiguous across Cosmos pages.
  // Finish a complete key before returning it; no payloads are read here.
  const iterator = container.items.query<SyncRow>({
    query: `SELECT ${projection}${filter}${cursor ? ' AND c.key > @after' : ''} ORDER BY c.key ASC`,
    parameters: [...scope, ...(cursor ? [{ name: '@after', value: cursor.slice(7) }] : [])],
  }, { partitionKey: partition, maxItemCount: 100 })
  const latest = new Map<string, SyncRow>()
  const started = performance.now()
  let cosmosPages = 0, retrievedRows = 0, requestCharge: number | null = 0
  let more = false
  do {
    const page = await iterator.fetchNext()
    cosmosPages++
    retrievedRows += page.resources.length
    requestCharge = requestCharge !== null && Number.isFinite(page.requestCharge) ? requestCharge + page.requestCharge : null
    more = foldSyncPage(page.resources, latest, userId, kind, pageSize)
  } while (!more && iterator.hasMoreResults())
  const rows = [...latest.values()]
  const items = rows.filter(row => !row.retirement).map(row => metadata(row, userId, kind))
  const retirements = rows.flatMap(row => row.retirement ? [{ key: row.key, retirement: row.retirement, sourceHash: row.retiredSourceHash,
    ...(row.retirementMigrated ? { migrated: true, ...(row.retirementReplay ? { replay: row.retirementReplay } : {}) } : {}) }] : [])
  const last = rows.at(-1)
  context.log?.('Personal sync listing metrics', { kind, pageSize, cosmosPages, retrievedRows,
    returnedKeys: rows.length, requestCharge, durationMs: Math.round(performance.now() - started) })
  return response(200, { items, ...(retirements.length ? { retirements } : {}), ...(more && last ? { cursor: `latest:${last.key}` } : {}) }, origin)
}

function foldSyncPage(rows: readonly SyncRow[], latest: Map<string, SyncRow>, userId: string, kind: SyncStore['kind'], pageSize: number): boolean {
  for (const row of rows) {
    metadata(row, userId, kind)
    const previous = latest.get(row.key)
    if (!previous && latest.size === pageSize) return true
    if (newer(row, previous)) latest.set(row.key, row)
  }
  return false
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
    if (etag) await container.item(document.id, partition).replace(document, { accessCondition: { type: 'IfMatch', condition: etag } })
    else await container.items.create(document)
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
      if (kind === 'track' && request.query.get('action') === 'inbox-retirement-archive') {
        const archive = await recoverInboxRetirementArchive({ ...store, latest: store.readCurrent }, request.query.get('key') ?? '')
        return response(200, archive, origin)
      }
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
