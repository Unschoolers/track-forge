import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, readBody, response } from '../http/http.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { cosmosTrackMarketplace } from '../marketplace/trackMarketplace.js'
import { decodeContent } from '../infrastructure/compressedContent.js'
import { MAX_TRACK_BYTES } from '../tracks/trackBackup.js'
import { MAX_MARKETPLACE_CURSOR_JSON_LENGTH, readMarketplaceCursor } from '../marketplace/marketplaceCursor.js'
export { ADMIN_ORIGIN } from './adminIdentity.js'

export const adminMarketHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'],
  errorMessage: 'Marketplace unavailable. Refresh and retry.',
  handle: async (request, _context, origin) => {
    const market = cosmosTrackMarketplace(getConfig())
    const body = request.method === 'POST' ? await readBody(request, MAX_MARKETPLACE_CURSOR_JSON_LENGTH) : {}
    if (request.method === 'POST' && body.action === 'inspect') {
      if (typeof body.trackId !== 'string' || typeof body.revision !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid inspection request.')
      const row = await market.read(body.trackId)
      if (!row || row.revision !== body.revision) throw new HttpError(HTTP_STATUS.conflict, 'Publication changed. Refresh the catalog.')
      return response(HTTP_STATUS.ok, { trackId: row.trackId, revision: row.revision, name: row.name, author: row.author,
        content: decodeContent(row.payload, MAX_TRACK_BYTES) }, origin)
    }
    if (body.action !== undefined && body.action !== 'list') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid marketplace action.')
    const url = new URL(request.url)
    const cursor = readMarketplaceCursor(body.cursor ?? url.searchParams.get('cursor') ?? undefined)
    const q = (typeof body.q === 'string' ? body.q : url.searchParams.get('q') ?? '').trim().slice(0, 128)
    const page = await market.list(cursor, 'new', q)
    return response(HTTP_STATUS.ok, { items: page.rows.map(row => ({ trackId: row.trackId, revision: row.revision,
      name: row.name, author: row.author, publishedAt: row.publishedAt, shortCode: row.shortCode,
      score: row.score ?? 0, hidden: row.moderated === true })), cursor: page.cursor }, origin)
  },
})

registerHttp('trackForgeAdminMarket', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/market', handler: adminMarketHandler })
