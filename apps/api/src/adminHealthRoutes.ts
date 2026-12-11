import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { HttpError, response } from './http.js'

export async function adminHealthHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    return response(200, { status: 'ok', checkedAt: Date.now() }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Admin health check failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Health check unavailable.' }, origin)
  }
}

app.http('trackForgeAdminHealth', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/health', handler: adminHealthHandler })
