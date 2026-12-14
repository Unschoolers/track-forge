import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { HttpError, response } from './http.js'
import { previewEarlyCupAdvance } from './adminCupAdvancePreview.js'

export async function adminCupAdvanceHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    if (request.method !== 'GET') throw new HttpError(405, 'Cup advance preview is read-only.')
    return response(200, await previewEarlyCupAdvance(getConfig(), Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Cup advance preview unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Cup advance preview unavailable. Retry.' }, origin)
  }
}
app.http('trackForgeAdminCupAdvance', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/cup-advance', handler: adminCupAdvanceHandler })
