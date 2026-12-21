import type { HttpRequest, InvocationContext } from '@azure/functions'
import { isSeasonId, winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { publishedSeasons } from '../admin/seasons/registry.js'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { readSeasonChampionship } from './seasonChampionship.js'

async function requestedSeason(config: ApiConfig, now: number, id: string | null) {
  if (id === null || id === winterSeason.id) return winterSeason
  if (!isSeasonId(id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid season ID.')
  const season = now < winterSeason.endsAt ? undefined : (await publishedSeasons(config))
    .find(item => item.id === id && item.startsAt <= now)
  if (!season) throw new HttpError(HTTP_STATUS.notFound, 'Season not found.')
  return season
}

export async function seasonChampionshipHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    const config = getConfig()
    const viewer = await gameUser(request, config.googleClientId)
    const now = Date.now()
    const season = await requestedSeason(config, now, request.query?.get('seasonId') ?? null)
    return response(HTTP_STATUS.ok, await readSeasonChampionship(config, viewer, now, season), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Season championship unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Season championship unavailable.' }, origin)
  }
}

registerHttp('trackForgeSeasonChampionship', {
  methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/season-championship', handler: seasonChampionshipHandler,
})
