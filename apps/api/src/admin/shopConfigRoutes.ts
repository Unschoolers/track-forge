import { HTTP_STATUS } from '../http/httpStatus.js'
import { readBody, response } from '../http/http.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { configuredAdminOwner } from './adminIdentity.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { publishShopConfig, readShopConfigWorkspace } from './shopConfig.js'

export const adminShopConfigHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'],
  errorMessage: 'Shop terms unavailable. Refresh and retry.',
  async handle(request, _context, origin) {
    const config = getConfig()
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await readShopConfigWorkspace(config), origin)
    const body = await readBody(request)
    return response(HTTP_STATUS.ok, await publishShopConfig(config, body, configuredAdminOwner().subject), origin)
  },
})

registerHttp('trackForgeAdminShopConfig', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/shop-config', handler: adminShopConfigHandler })
