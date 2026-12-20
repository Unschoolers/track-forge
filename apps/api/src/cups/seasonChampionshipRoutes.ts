import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { readSeasonChampionship } from './seasonChampionship.js'

export async function seasonChampionshipHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    const config = getConfig()
    const viewer = await gameUser(request, config.googleClientId)
    return response(HTTP_STATUS.ok, await readSeasonChampionship(config, viewer, Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Season championship unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Season championship unavailable.' }, origin)
  }
}

registerHttp('trackForgeSeasonChampionship', {
  methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/season-championship', handler: seasonChampionshipHandler,
})
