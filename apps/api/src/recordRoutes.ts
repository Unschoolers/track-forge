import './publicRankedRoutes.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, response } from './http.js'
import { rankedRecords, recordsEnabled } from './raceRecordStorage.js'

export function recordHandler(action: 'leaderboard' | 'ghost') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      if (!recordsEnabled()) return response(503, { error: 'Cloud service temporarily unavailable.' }, origin)
      if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
      const config = getConfig()
      const userId = await gameUser(request, config.googleClientId)
      const trackId = request.query.get('trackId') ?? ''
      const revision = request.query.get('revision') ?? ''
      const leaderboardId = request.query.get('leaderboardId') ?? ''
      const records = rankedRecords(config)
      if (action === 'leaderboard') {
        return response(200, { records: await records.leaderboard(userId, trackId, revision, leaderboardId) }, origin)
      }
      return { ...response(200, undefined, origin), body: await records.ghost(userId, trackId, revision, leaderboardId) }
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Ranked record preview failed', error instanceof Error ? error.name : 'Unknown error')
      return response(503, { error: 'Ranked record preview unavailable.' }, origin)
    }
  }
}
for (const action of ['leaderboard', 'ghost'] as const) {
  app.http('trackForgeRecord' + action, {
    methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/records/' + action, handler: recordHandler(action),
  })
}
