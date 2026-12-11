import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { getConfig } from './config.js'
import { HttpError, readBody, response } from './http.js'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { cosmosTrackMarketplace } from './trackMarketplace.js'
import { decodeContent } from './compressedContent.js'
import { MAX_TRACK_BYTES } from './trackBackup.js'
import { MAX_MARKETPLACE_CURSOR_JSON_LENGTH, readMarketplaceCursor } from './marketplaceCursor.js'
export { ADMIN_ORIGIN }

export async function adminMarketHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    const supplied = request.headers.get('origin')
    if (supplied !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = supplied
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    const market = cosmosTrackMarketplace(getConfig())
    if (request.method === 'GET' || request.method === 'POST') {
      const body = request.method === 'POST' ? await readBody(request, MAX_MARKETPLACE_CURSOR_JSON_LENGTH) : {}
      if (request.method === 'POST' && body.action === 'inspect') {
        if (typeof body.trackId !== 'string' || typeof body.revision !== 'string') throw new HttpError(400, 'Invalid inspection request.')
        const row = await market.read(body.trackId)
        if (!row || row.revision !== body.revision) throw new HttpError(409, 'Publication changed. Refresh the catalog.')
        return response(200, { trackId: row.trackId, revision: row.revision, name: row.name, author: row.author,
          content: decodeContent(row.payload, MAX_TRACK_BYTES) }, origin)
      }
      if (body.action !== undefined && body.action !== 'list') throw new HttpError(400, 'Invalid marketplace action.')
      const url = new URL(request.url)
      const cursor = readMarketplaceCursor(body.cursor ?? url.searchParams.get('cursor') ?? undefined)
      const q = (typeof body.q === 'string' ? body.q : url.searchParams.get('q') ?? '').trim().slice(0, 128)
      const page = await market.list(cursor, 'new', q)
      return response(200, { items: page.rows.map(row => ({ trackId: row.trackId, revision: row.revision,
        name: row.name, author: row.author, publishedAt: row.publishedAt, shortCode: row.shortCode,
        score: row.score ?? 0, hidden: row.moderated === true })), cursor: page.cursor }, origin)
    }
    throw new HttpError(405, 'Method not allowed.')
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Admin marketplace operation failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Marketplace unavailable. Refresh and retry.' }, origin)
  }
}

app.http('trackForgeAdminMarket', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/market', handler: adminMarketHandler })
