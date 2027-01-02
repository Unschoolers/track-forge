import { recordAdminAction } from '../adminActionHistory.js'
import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { getConfig, type ApiConfig } from '../../infrastructure/config.js'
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

async function seasonWorkspace(config: ApiConfig) {
  const [registry, windows] = await Promise.all([readSeasonRegistry(config, 'current'), seasonWindows(config, Date.now())])
  return { items: registry?.records ?? [], windows, music: registry?.music ?? [], posters: registry?.posters ?? [],
    ...(registry?.backgroundRewards?.length ? { backgroundRewards: registry.backgroundRewards } : {}) }
}

async function seasonCommand(config: ApiConfig, body: Record<string, unknown>, context: InvocationContext) {
  if (body.action === 'music' || body.action === 'poster') {
    const action = body.action === 'music' ? 'season-music-changed' : 'season-poster-changed'
    return changeMedia(config, body, revision => recordAdminAction(context, action, [revision]))
  }
  const item = await changeSeason(config, body, configuredAdminOwner().subject)
  if (typeof body.operationId === 'string' && (body.action === 'publish' || body.action === 'cancel'))
    await recordAdminAction(context, body.action === 'publish' ? 'season-published' : 'season-cancelled', [body.operationId])
  return { item }
}

export const adminSeasonsHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Season Studio unavailable.',
  async handle(request, context, origin) {
    const config = getConfig()
    const result = request.method === 'GET' ? await seasonWorkspace(config) : await seasonCommand(config, await readBody(request), context)
    return response(HTTP_STATUS.ok, result, origin)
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
