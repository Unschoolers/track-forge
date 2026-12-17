import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { HttpError, response } from '../http/http.js'

export interface AdminRouteOptions {
  methods: readonly string[]
  errorMessage: string
  handle: (request: HttpRequest, context: InvocationContext, origin: string) => Promise<HttpResponseInit> | HttpResponseInit
}

/** Shared owner-only boundary for standalone Admin Studio endpoints. */
export function createAdminRouteHandler(options: AdminRouteOptions) {
  return async (request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> => {
    let origin: string | undefined
    try {
      if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
      origin = ADMIN_ORIGIN
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      await authorizeModerator(request)
      if (!options.methods.includes(request.method)) throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      return await options.handle(request, context, origin)
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.status === HTTP_STATUS.serviceUnavailable && error.cause !== undefined)
          logBackendException(context, options.errorMessage, error)
        return response(error.status, { error: error.message }, origin)
      }
      logBackendException(context, options.errorMessage, error)
      return response(HTTP_STATUS.serviceUnavailable, { error: options.errorMessage }, origin)
    }
  }
}
