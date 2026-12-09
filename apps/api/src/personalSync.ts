import { cleanInboxRetirementHistory, parseHistoryCleanupRequest } from './migrations/inboxChallengeHistoryV1.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { decodeContent, encodeContent, ensureDocumentFits, type CompressedContent } from './compressedContent.js'
import { digest, isDigest } from './trackBackup.js'
import type { InboxRetirementProof } from './publicationValidation.js'
import { commitInboxTrackRetirement, parseRetirementRequest, previewInboxTrackRetirement, recoverInboxRetirementArchive } from './migrations/inboxChallengeTracksV1.js'

const kinds = { track: ['tracks', 'trackId', 6_000_000], score: ['records', 'leaderboardId', 500_000],
  ghost: ['ghosts', 'ghostId', 1_000_000] } as const
type Kind = keyof typeof kinds
interface SyncMetadata { id: string; key: string; hash: string; createdAt: number }
type SyncRow = SyncMetadata & { userId: string; kind: 'personal-sync'; schemaVersion?: number;
  versionId?: string; sequence?: number; retirement?: InboxRetirementProof; retiredSourceHash?: string }
type SyncDocument = SyncRow & { payload: CompressedContent; _etag?: string }
const currentId = (kind: Kind, key: string) => digest(JSON.stringify(['personal-sync-current', kind, key]))
const versionId = (kind: Kind, key: string, hash: string, sequence: number) => digest(JSON.stringify([kind, key, hash, sequence]))
const projection = 'c.id, c.key, c.hash, c.createdAt, c.userId, c.kind, c.schemaVersion, c.versionId, c.sequence, c.retirement, c.retiredSourceHash'

function metadata(row: SyncRow, userId: string, kind: Kind): SyncMetadata {
  if (row.userId !== userId || row.kind !== 'personal-sync' || !isDigest(row.id) || !isDigest(row.hash) ||
      typeof row.key !== 'string' || !row.key || row.key.length > 512 || !Number.isSafeInteger(row.createdAt)) throw new Error('Invalid private sync item.')
  let id = row.id
  if (row.schemaVersion === 2) {
    if (row.id !== currentId(kind, row.key) || typeof row.sequence !== 'number' || !Number.isSafeInteger(row.sequence) ||
        row.sequence < 1 || row.versionId !== versionId(kind, row.key, row.hash, row.sequence)) throw new Error('Invalid current sync item.')
    id = row.versionId
  } else if (row.schemaVersion !== undefined || row.id !== digest(JSON.stringify([kind, row.key, row.hash]))) {
    throw new Error('Invalid legacy sync item.')
  }
  return { id, key: row.key, hash: row.hash, createdAt: row.createdAt }
}
function newer(candidate: SyncRow, previous?: SyncRow): boolean {
  if (!previous) return true
  if ((candidate.schemaVersion === 2) !== (previous.schemaVersion === 2)) return candidate.schemaVersion === 2
  return candidate.createdAt > previous.createdAt || (candidate.createdAt === previous.createdAt && candidate.id > previous.id)
}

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

function createSyncStore(config: ReturnType<typeof getConfig>, userId: string, kind: Kind) {
  const [name, partitionField, maximum] = kinds[kind]
  const partition = digest(JSON.stringify(['personal-sync', userId]))
  const container = cosmosContainer(config, name)
  const read = async (id: string) => {
    try { return (await withCosmosRetry(() => container.item(id, partition).read<SyncDocument>())).resource ?? null }
    catch (error) { if (isNotFoundError(error)) return null; throw error }
  }
  const scope = [{ name: '@kind', value: 'personal-sync' }, { name: '@user', value: userId }]
  const filter = ' FROM c WHERE c.kind = @kind AND c.userId = @user'
  const readCurrent = async (key: string) => {
    const row = await read(currentId(kind, key))
    if (row) {
      metadata(row, userId, kind)
      if (row.schemaVersion !== 2 || row.key !== key || !row._etag) throw new Error('Invalid current sync document.')
    }
    return row
  }
  // Existing immutable documents are deliberately left alone. Before the first
  // current save, use the latest legacy snapshot, not an arbitrary older one.
  const latestLegacy = async (key: string) => {
    const result = await container.items.query<SyncRow>({
      query: `SELECT ${projection}${filter} AND c.key = @key`,
      parameters: [...scope, { name: '@key', value: key }],
    }, { partitionKey: partition }).fetchAll()
    let latest: SyncRow | undefined
    for (const row of result.resources) {
      metadata(row, userId, kind)
      if (row.key !== key) throw new Error('Invalid sync key.')
      if (newer(row, latest)) latest = row
    }
    return latest
  }
  return { userId, kind, maximum, partitionField, partition, container, read, readCurrent, latestLegacy, scope, filter }
}
type SyncStore = ReturnType<typeof createSyncStore>

async function getItem(store: SyncStore, id: string, origin: string | undefined) {
  const { read, readCurrent, latestLegacy, container, scope, filter, partition, userId, kind, maximum } = store
  if (!isDigest(id)) throw new HttpError(400, 'Invalid sync ID.')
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
  if (!row || row.retirement) throw new HttpError(404, 'Sync item not found.')
  const info = metadata(row, userId, kind)
  if (info.id !== id) throw new HttpError(404, 'Sync version changed; retry synchronization.')
  const content = decodeContent(row.payload, maximum)
  if (digest(content) !== info.hash) throw new Error('Corrupted sync item.')
  return response(200, { ...info, content }, origin)
}

async function listItems(store: SyncStore, cursor: string | null, origin: string | undefined) {
  const { container, scope, filter, partition, userId, kind } = store
  if (cursor && (!cursor.startsWith('latest:') || cursor.length > 519 || cursor.length === 7)) throw new HttpError(400, 'Invalid sync cursor; restart synchronization.')
  // Order by key so all versions of a key are contiguous across Cosmos pages.
  // Finish a complete key before returning it; no payloads are read here.
  const iterator = container.items.query<SyncRow>({
    query: `SELECT ${projection}${filter}${cursor ? ' AND c.key > @after' : ''} ORDER BY c.key ASC`,
    parameters: [...scope, ...(cursor ? [{ name: '@after', value: cursor.slice(7) }] : [])],
  }, { partitionKey: partition, maxItemCount: 100 })
  const latest = new Map<string, SyncRow>()
  let more = false
  do {
    const page = await iterator.fetchNext()
    more = foldSyncPage(page.resources, latest, userId, kind)
  } while (!more && iterator.hasMoreResults())
  const rows = [...latest.values()]
  const items = rows.filter(row => !row.retirement).map(row => metadata(row, userId, kind))
  const retirements = rows.flatMap(row => row.retirement ? [{ key: row.key, retirement: row.retirement, sourceHash: row.retiredSourceHash }] : [])
  const last = rows.at(-1)
  return response(200, { items, ...(retirements.length ? { retirements } : {}), ...(more && last ? { cursor: `latest:${last.key}` } : {}) }, origin)
}

function foldSyncPage(rows: readonly SyncRow[], latest: Map<string, SyncRow>, userId: string, kind: SyncStore['kind']): boolean {
  for (const row of rows) {
    metadata(row, userId, kind)
    const previous = latest.get(row.key)
    if (!previous && latest.size === 25) return true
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

async function saveItem(store: SyncStore, request: HttpRequest, origin: string | undefined) {
  const { maximum, kind, readCurrent, latestLegacy, userId, partitionField, partition, container } = store
  const body = await readSaveBody(request, maximum)
  const key = body.key
  const hash = digest(body.content)
  const id = currentId(kind, key)
  const current = await readCurrent(key)
  if (current?.retirement) throw new HttpError(409, 'Track ID retired; synchronize using an updated game.')
  if (current?.hash === hash) return response(200, metadata(current, userId, kind), origin)
  const previous = current ?? await latestLegacy(key)
  validateSyncWrite(current, previous, body.baseHash, hash)
  const etag = current?._etag
  if (current && !etag) throw new Error('Current sync document has no ETag.')
  const sequence = (current?.sequence ?? 0) + 1
  if (!Number.isSafeInteger(sequence)) throw new Error('Invalid sync sequence.')
  const document = { id, [partitionField]: partition, userId, kind: 'personal-sync' as const, key, hash,
    schemaVersion: 2, sequence, versionId: versionId(kind, key, hash, sequence),
    createdAt: Math.max(Date.now(), (previous?.createdAt ?? 0) + 1), payload: encodeContent(body.content, maximum) }
  ensureDocumentFits(document)
  try {
    if (etag) await container.item(id, partition).replace(document, { accessCondition: { type: 'IfMatch', condition: etag } })
    else await container.items.create(document)
  } catch (error) {
    if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
    const committed = await readCurrent(key)
    if (committed?.hash === hash) return response(200, metadata(committed, userId, kind), origin)
    throw new HttpError(409, 'Cloud snapshot changed; synchronize before saving.')
  }
  return response(200, metadata(document, userId, kind), origin)
}


async function inboxRetirement(store: SyncStore, request: HttpRequest, origin: string | undefined, action: string) {
  const body = await readBody(request)
  const migrationStore = {
    container: store.container, partition: store.partition, userId: store.userId, maximum: store.maximum,
    currentId: (key: string) => currentId('track', key),
    versionId: (key: string, hash: string, sequence: number) => versionId('track', key, hash, sequence),
    latest: async (key: string) => {
      const current = await store.readCurrent(key)
      if (current) return current
      const legacy = await store.latestLegacy(key)
      return legacy ? store.read(legacy.id) : null
    },
  }
  if (action === 'inbox-retirement-history') return response(200, await cleanInboxRetirementHistory(migrationStore, parseHistoryCleanupRequest(body)), origin)
  const input = parseRetirementRequest(body)
  const result = action === 'inbox-retirement-commit' ? await commitInboxTrackRetirement(migrationStore, input) : await previewInboxTrackRetirement(migrationStore, input)
  return response(200, result, origin)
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
    const store = createSyncStore(config, userId, kind)
    if (request.method === 'GET') {
      if (kind === 'track' && request.query.get('action') === 'inbox-retirement-archive') {
        const archive = await recoverInboxRetirementArchive({ ...store, latest: store.readCurrent }, request.query.get('key') ?? '')
        return response(200, archive, origin)
      }
      const id = request.query.get('id')
      return await (id ? getItem(store, id, origin) : listItems(store, request.query.get('cursor'), origin))
    }
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const action = request.query.get('action')
    if (kind === 'track' && action && ['inbox-retirement-preview', 'inbox-retirement-commit', 'inbox-retirement-history'].includes(action)) return await inboxRetirement(store, request, origin, action)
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
