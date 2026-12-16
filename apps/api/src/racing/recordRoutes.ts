import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import './publicRankedRoutes.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { rankedRecords, recordsEnabled } from './raceRecordStorage.js'

export function recordHandler(action: 'leaderboard' | 'ghost') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (!recordsEnabled()) return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
      if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      const config = getConfig()
      const userId = await gameUser(request, config.googleClientId)
      const trackId = request.query.get('trackId') ?? ''
      const revision = request.query.get('revision') ?? ''
      const leaderboardId = request.query.get('leaderboardId') ?? ''
      const records = rankedRecords(config)
      if (action === 'leaderboard') {
        return response(HTTP_STATUS.ok, { records: await records.leaderboard(userId, trackId, revision, leaderboardId) }, origin)
      }
      return { ...response(HTTP_STATUS.ok, undefined, origin), body: await records.ghost(userId, trackId, revision, leaderboardId) }
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Ranked record preview failed', error)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Ranked record preview unavailable.' }, origin)
    }
  }
}
for (const action of ['leaderboard', 'ghost'] as const) {
  registerHttp(`trackForgeRecord${action}`, {
    methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: `trackforge/records/${action}`, handler: recordHandler(action),
  })
}
