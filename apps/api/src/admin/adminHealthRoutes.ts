import { logBackendException } from '../infrastructure/backendException.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { checkPlayersConnectivity } from '../progression/repository.js'
import { getConfig } from '../infrastructure/config.js'
import { createMetadataProbe, operationsHealth } from './operations/health.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { response } from '../http/http.js'

export const adminHealthHandler = createAdminRouteHandler({ methods: ['GET'], errorMessage: 'Health check unavailable.', handle: (_request, _context, origin) => response(HTTP_STATUS.ok, { status: 'ok', checkedAt: Date.now() }, origin) })

registerHttp('trackForgeAdminHealth', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/health', handler: adminHealthHandler })

const readCosmosHealth = createMetadataProbe(() => checkPlayersConnectivity(getConfig()))

export const adminOperationsHealthHandler = createAdminRouteHandler({
  methods: ['POST'],
  errorMessage: 'Dependency health check unavailable.',
  handle: async (_request, context, origin) => {
    const cosmos = await readCosmosHealth(error => logBackendException(context, 'Admin Cosmos metadata probe failed', error))
    if (cosmos.status === 'unavailable' && cosmos.reason !== 'probe-failed') context.warn('Admin Cosmos metadata probe unavailable', cosmos.reason)
    return response(HTTP_STATUS.ok, operationsHealth(cosmos), origin)
  },
})

registerHttp('trackForgeAdminOperationsHealth', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/operations/health', handler: adminOperationsHealthHandler,
})
