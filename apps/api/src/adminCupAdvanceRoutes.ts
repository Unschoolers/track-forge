import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { HttpError, readBody, response } from './http.js'
import { previewEarlyCupAdvance } from './adminCupAdvancePreview.js'
import { executeEarlyCupAdvance } from './adminCupAdvance.js'

export async function adminCupAdvanceHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    const config = getConfig()
    if (request.method === 'GET') return response(200, await previewEarlyCupAdvance(config, Date.now()), origin)
    if (request.method === 'POST') return response(200, await executeEarlyCupAdvance(config, await readBody(request, 4096)), origin)
    throw new HttpError(405, 'Method not allowed.')
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Cup advance unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Cup advance unavailable. Refresh the calendar before retrying.' }, origin)
  }
}
app.http('trackForgeAdminCupAdvance', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/cup-advance', handler: adminCupAdvanceHandler })
