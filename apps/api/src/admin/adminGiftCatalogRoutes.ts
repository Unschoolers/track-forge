import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, response } from '../http/http.js'
import { giftProtocolVersion } from '../progression/giftProtocol.js'
import { readGiftCatalog } from '../progression/giftCatalogStore.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'

function catalogCursor(raw: string | null): number | undefined {
  if (raw === null) return undefined
  const week = Number(raw)
  if (!/^[0-9]+$/.test(raw) || !isWeeklyCupId(week))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift catalog week.')
  return week
}

export const adminGiftCatalogHandler = createAdminRouteHandler({
  methods: ['GET'],
  errorMessage: 'Gift catalog unavailable.',
  async handle(request, _context, origin) {
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const version = giftProtocolVersion(request.query, true)
    const beforeWeek = catalogCursor(request.query.get('beforeWeek'))
    const config = getConfig()
    const now = Date.now()
    const catalog = version === 1 ? await readGiftCatalog(config, now, beforeWeek) : await readGiftCatalog(config, now, beforeWeek, version)
    return response(HTTP_STATUS.ok, catalog, origin)
  },
})

registerHttp('trackForgeAdminGiftCatalog', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/gift-catalog', handler: adminGiftCatalogHandler })
