import { compatibleShopConfig, supportsLightTrails } from './shopCompatibility.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { publicShopConfig } from '../../../../src/domain/progression/shopOffers.js'
import { readShopConfig } from '../admin/shopConfig.js'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { commitShopOperation, readShopOperation } from './shopStore.js'

function shopHandler(action: 'config' | 'commit' | 'receipt') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true')
        return response(HTTP_STATUS.serviceUnavailable, { error: 'The shop is unavailable.' }, origin)
      const config = getConfig()
      const playerId = await gameUser(request, config.googleClientId)
      const expanded = supportsLightTrails(request)
      if (action === 'config') {
        const terms = await readShopConfig(config)
        return response(HTTP_STATUS.ok, { config: compatibleShopConfig(publicShopConfig(terms, Date.now()), expanded) }, origin)
      }
      const receipt = action === 'commit'
        ? await commitShopOperation(config, playerId, await readBody(request, 4096), undefined, expanded)
        : await readShopOperation(config, playerId, request.params.operationId ?? '', expanded)
      return response(HTTP_STATUS.ok, { receipt }, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Shop request failed', error)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'The shop is unavailable.' }, origin)
    }
  }
}

registerHttp('trackForgeShop', {
  methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/shop', handler: shopHandler('config'),
})
registerHttp('trackForgeCommitShopOperation', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/shop/operations', handler: shopHandler('commit'),
})
registerHttp('trackForgeReadShopOperation', {
  methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/shop/operations/{operationId}', handler: shopHandler('receipt'),
})
