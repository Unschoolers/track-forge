import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeGoogleOwner, configuredAdminOwner } from './adminIdentity.js'
import { adminSessionStore, createAdminSession, useAdminProof } from './adminSessions.js'
import { getConfig } from './config.js'
import { HttpError, readBody, response } from './http.js'

export function adminSessionHandler(action: 'exchange' | 'refresh' | 'logout') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
      origin = ADMIN_ORIGIN
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
      const owner = configuredAdminOwner()
      if (action === 'exchange') await authorizeGoogleOwner(request, owner)
      const body = await readBody(request, 2048)
      const store = adminSessionStore(getConfig())
      if (action === 'exchange') return response(200, await createAdminSession(store, owner, body.publicKey), origin)
      const result = await useAdminProof(store, owner, action, body)
      return action === 'logout' ? response(204, undefined, origin) : response(200, result, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Admin session operation failed', action, error instanceof Error ? error.name : 'Unknown error')
      return response(503, { error: 'Admin session temporarily unavailable.' }, origin)
    }
  }
}
for (const action of ['exchange', 'refresh', 'logout'] as const) {
  app.http(`trackForgeAdminSession${action}`, {
    methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/admin/session/${action}`, handler: adminSessionHandler(action),
  })
}
