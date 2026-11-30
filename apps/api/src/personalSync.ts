import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, response } from './http.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from './cosmosErrors.js'
import { decodeContent, encodeContent, ensureDocumentFits, type CompressedContent } from './compressedContent.js'
import { digest, isDigest } from './trackBackup.js'
import { trackPreviewAllowed } from './trackRoutes.js'

const kinds = { track: ['tracks', 'trackId', 6_000_000], score: ['records', 'leaderboardId', 500_000],
  ghost: ['ghosts', 'ghostId', 1_000_000] } as const
type Kind = keyof typeof kinds
interface SyncMetadata { id: string; key: string; hash: string; createdAt: number }
type SyncDocument = SyncMetadata & { userId: string; kind: 'personal-sync'; payload: CompressedContent }

function metadata(row: SyncDocument, userId: string): SyncMetadata {
  if (row.userId !== userId || row.kind !== 'personal-sync' || !isDigest(row.id) || !isDigest(row.hash) ||
      typeof row.key !== 'string' || row.key.length > 512 || !Number.isSafeInteger(row.createdAt)) throw new Error('Invalid private sync item.')
  return { id: row.id, key: row.key, hash: row.hash, createdAt: row.createdAt }
}

export async function personalSyncHandler(request: HttpRequest, context: InvocationContext) {
  if (process.env.TRACKFORGE_ENABLED !== 'true' || process.env.TRACKFORGE_TRACKS_ENABLED !== 'true') return response(404, { error: 'Not found.' })
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    if (!trackPreviewAllowed(userId)) throw new HttpError(403, 'Private synchronization is not authorized.')
    const kind = request.query.get('kind')
    if (!kind || !Object.hasOwn(kinds, kind)) throw new HttpError(400, 'Invalid sync kind.')
    if (kind !== 'track' && process.env.TRACKFORGE_RECORDS_ENABLED !== 'true') throw new HttpError(404, 'Record synchronization is disabled.')
    const [name, partitionField, maximum] = kinds[kind as Kind]
    const partition = digest(JSON.stringify(['personal-sync', userId]))
    const container = cosmosContainer(config, name)
    const read = async (id: string) => {
      try { return (await withCosmosRetry(() => container.item(id, partition).read<SyncDocument>())).resource ?? null }
      catch (error) { if (isNotFoundError(error)) return null; throw error }
    }
    if (request.method === 'GET') {
      const id = request.query.get('id')
      if (id) {
        if (!isDigest(id)) throw new HttpError(400, 'Invalid sync ID.')
        const row = await read(id)
        if (!row) throw new HttpError(404, 'Sync item not found.')
        const info = metadata(row, userId)
        const content = decodeContent(row.payload, maximum)
        if (digest(content) !== info.hash || digest(JSON.stringify([kind, info.key, info.hash])) !== id) throw new Error('Corrupted sync item.')
        return response(200, { ...info, content }, origin)
      }
      const cursor = request.query.get('cursor') ?? undefined
      if (cursor && cursor.length > 8192) throw new HttpError(400, 'Invalid cursor.')
      const page = await container.items.query<SyncDocument>({
        query: 'SELECT c.id, c.key, c.hash, c.createdAt, c.userId, c.kind FROM c WHERE c.kind = @kind AND c.userId = @user',
        parameters: [{ name: '@kind', value: 'personal-sync' }, { name: '@user', value: userId }],
      }, { partitionKey: partition, maxItemCount: 25, ...(cursor ? { continuationToken: cursor } : {}) }).fetchNext()
      return response(200, { items: page.resources.map(row => metadata(row, userId)),
        ...(page.continuationToken ? { cursor: page.continuationToken } : {}) }, origin)
    }
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const raw = await request.text()
    // JSON escaping may expand the raw payload; enforce decoded byte size below.
    if (Buffer.byteLength(raw) > maximum * 6 + 4096) throw new HttpError(413, 'Sync request too large.')
    let body: { key?: unknown; content?: unknown }
    try { body = JSON.parse(raw) } catch { throw new HttpError(400, 'Invalid sync JSON.') }
    if (!body || typeof body.key !== 'string' || !body.key || body.key.length > 512 ||
        typeof body.content !== 'string' || !body.content) throw new HttpError(400, 'Invalid sync item.')
    if (Buffer.byteLength(body.content) > maximum) throw new HttpError(413, 'Sync item too large.')
    try { JSON.parse(body.content) } catch { throw new HttpError(400, 'Invalid sync content.') }
    const hash = digest(body.content)
    const id = digest(JSON.stringify([kind, body.key, hash]))
    const existing = await read(id)
    if (existing) return response(200, metadata(existing, userId), origin)
    const document = { id, [partitionField]: partition, userId, kind: 'personal-sync' as const,
      key: body.key, hash, createdAt: Date.now(), payload: encodeContent(body.content, maximum) }
    ensureDocumentFits(document)
    try { await withCosmosRetry(() => container.items.create(document)) }
    catch (error) { if (!isConflictError(error)) throw error }
    const committed = await read(id)
    if (!committed) throw new Error('Sync item was not persisted.')
    return response(200, metadata(committed, userId), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Private synchronization failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Private synchronization unavailable.' }, origin)
  }
}
app.http('trackForgePersonalSync', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/personal-sync', handler: personalSyncHandler })
