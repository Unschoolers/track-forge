import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { HttpError, response } from '../http/http.js'
import { readSeasonalCatalog } from '../progression/seasonal.js'

/** Read-only owner capability. No player inventory, grants or database access. */
export async function adminFeatureLabHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorizeModerator(request)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    return response(HTTP_STATUS.ok, { seasonalEvents: readSeasonalCatalog() }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Feature Lab unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Feature Lab unavailable.' }, origin)
  }
}
registerHttp('trackForgeAdminFeatureLab', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/feature-lab', handler: adminFeatureLabHandler })
