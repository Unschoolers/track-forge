import { recordAdminAction } from './adminActionHistory.js'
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
  async handle(request, context, origin) {
    const config = getConfig()
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await readShopConfigWorkspace(config), origin)
    const body = await readBody(request)
    const result = await publishShopConfig(config, body, configuredAdminOwner().subject)
    await recordAdminAction(context, 'shop-published', [result.config.revision], result.history[0]?.publishedAt)
    return response(HTTP_STATUS.ok, result, origin)
  },
})

registerHttp('trackForgeAdminShopConfig', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/shop-config', handler: adminShopConfigHandler })
