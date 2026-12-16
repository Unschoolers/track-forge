import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest } from '@azure/functions'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { currentClientVersion } from './clientVersion.js'

export function clientVersionHandler(request: HttpRequest) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    return response(HTTP_STATUS.ok, currentClientVersion(request), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    throw error
  }
}

registerHttp('trackForgeClientVersion', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/client-version', handler: clientVersionHandler })
