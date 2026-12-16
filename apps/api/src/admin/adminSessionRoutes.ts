import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeGoogleOwner, configuredAdminOwner } from './adminIdentity.js'
import { adminSessionStore, createAdminSession, useAdminProof } from './adminSessions.js'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, readBody, response } from '../http/http.js'

export function adminSessionHandler(action: 'exchange' | 'refresh' | 'logout') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
      origin = ADMIN_ORIGIN
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      const owner = configuredAdminOwner()
      if (action === 'exchange') await authorizeGoogleOwner(request, owner)
      const body = await readBody(request, 2048)
      const store = adminSessionStore(getConfig())
      if (action === 'exchange') return response(HTTP_STATUS.ok, await createAdminSession(store, owner, body.publicKey), origin)
      const result = await useAdminProof(store, owner, action, body)
      return action === 'logout' ? response(HTTP_STATUS.noContent, undefined, origin) : response(HTTP_STATUS.ok, result, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Admin session operation failed', error, action)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Admin session temporarily unavailable.' }, origin)
    }
  }
}
for (const action of ['exchange', 'refresh', 'logout'] as const) {
  registerHttp(`trackForgeAdminSession${action}`, {
    methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/admin/session/${action}`, handler: adminSessionHandler(action),
  })
}
