import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { changeProgress, initializeProgress, readProgress } from './repository.js'
import { claimReward, equipPaint, publicProgress, refreshProgress } from './progress.js'

type Action = 'inventory' | 'initialize' | 'claim' | 'paint'
export function handler(action: Action) {
  return async (request: HttpRequest, context: InvocationContext) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(404, { error: 'Not found.' })
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      const config = getConfig()
      const userId = await gameUser(request, config.googleClientId)
      const now = Date.now()
      let progress: Awaited<ReturnType<typeof readProgress>>
      if (action === 'inventory') progress = await readProgress(config, userId)
      else {
        const body = await readBody(request)
        if (action === 'initialize') progress = await initializeProgress(config, userId, now, body.legacy)
        else progress = await changeProgress(config, userId, current => action === 'claim'
          ? claimReward(current, now, body) : equipPaint(refreshProgress(current, now), body))
      }
      return response(200, { userId, progress: progress ? publicProgress(refreshProgress(progress, now)) : null }, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Track Forge progression failed', error instanceof Error ? error.name : 'Unknown error')
      return response(500, { error: 'Track Forge progression unavailable.' }, origin)
    }
  }
}

for (const action of ['inventory', 'initialize', 'claim', 'paint'] as const) {
  app.http('trackForge' + action, {
    methods: [action === 'inventory' ? 'GET' : 'POST', 'OPTIONS'],
    authLevel: 'anonymous', route: 'trackforge/' + action, handler: handler(action),
  })
}
