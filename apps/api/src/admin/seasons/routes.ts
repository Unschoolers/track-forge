import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { getConfig } from '../../infrastructure/config.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { readBody, response } from '../../http/http.js'
import { configuredAdminOwner } from '../adminIdentity.js'
import { createAdminRouteHandler } from '../adminRoute.js'
import { changeSeason } from './store.js'
import { listSeasons } from './registry.js'
import { seasonWindows } from './windows.js'

export const adminSeasonsHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Season Studio unavailable.',
  async handle(request, _context, origin) {
    const config = getConfig()
    if (request.method === 'GET') {
      const [items, windows] = await Promise.all([listSeasons(config), seasonWindows(config, Date.now())])
      return response(HTTP_STATUS.ok, { items, windows }, origin)
    }
    const item = await changeSeason(config, await readBody(request), configuredAdminOwner().subject)
    return response(HTTP_STATUS.ok, { item }, origin)
  },
})

registerHttp('trackForgeAdminSeasons', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/seasons', handler: adminSeasonsHandler })
