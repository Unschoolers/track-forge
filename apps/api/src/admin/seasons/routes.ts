import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { getConfig } from '../../infrastructure/config.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { logBackendException } from '../../infrastructure/backendException.js'
import { allowedOrigin, HttpError, readBody, response } from '../../http/http.js'
import { configuredAdminOwner } from '../adminIdentity.js'
import { createAdminRouteHandler } from '../adminRoute.js'
import { changeSeason } from './store.js'
import { activeMedia, changeMedia } from './media.js'
import { readSeasonRegistry } from './registry.js'
import { seasonWindows } from './windows.js'

export const adminSeasonsHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Season Studio unavailable.',
  async handle(request, _context, origin) {
    const config = getConfig()
    if (request.method === 'GET') {
      const [registry, windows] = await Promise.all([readSeasonRegistry(config, 'current'), seasonWindows(config, Date.now())])
      return response(HTTP_STATUS.ok, { items: registry?.records ?? [], windows,
        music: registry?.music ?? [], posters: registry?.posters ?? [],
        ...(registry?.backgroundRewards?.length ? { backgroundRewards: registry.backgroundRewards } : {}) }, origin)
    }
    const body = await readBody(request)
    if (body.action === 'music' || body.action === 'poster')
      return response(HTTP_STATUS.ok, await changeMedia(config, body), origin)
    const item = await changeSeason(config, body, configuredAdminOwner().subject)
    return response(HTTP_STATUS.ok, { item }, origin)
  },
})

registerHttp('trackForgeAdminSeasons', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/seasons', handler: adminSeasonsHandler })

export async function seasonMediaHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const registry = await readSeasonRegistry(getConfig())
    return response(HTTP_STATUS.ok, activeMedia(registry, Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Season media unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Season media unavailable.' }, origin)
  }
}

registerHttp('trackForgeSeasonMedia', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/season-media', handler: seasonMediaHandler })
