import type { HttpRequest, InvocationContext } from '@azure/functions'
import { isCupPracticeOwner } from '../admin/adminIdentity.js'
import { studioCursor } from '../admin/contentStudioCursor.js'
import { listPublishedLegendarySkins } from '../admin/contentStudioStore.js'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'

/** Owner-only Garage discovery. Catalog membership is never proof of ownership. */
export async function vehicleSkinCatalogHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const subject = await gameUser(request, getConfig().googleClientId)
    if (!isCupPracticeOwner(subject)) throw new HttpError(HTTP_STATUS.forbidden, 'Administrator access required.')
    const page = await listPublishedLegendarySkins(studioCursor(request.query))
    return response(HTTP_STATUS.ok, page, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Vehicle skin catalog unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Vehicle skin catalog unavailable.' }, origin)
  }
}

registerHttp('trackForgeVehicleSkinCatalog', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/vehicle-skins', handler: vehicleSkinCatalogHandler })
