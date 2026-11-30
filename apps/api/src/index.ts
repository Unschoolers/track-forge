import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { changeProgress, initializeProgress, readProgress, checkPlayersConnectivity } from './repository.js'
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

/** Separate opt-in authentication preview: never reads or mutates player inventory. */
export async function sessionHandler(request: HttpRequest, context: InvocationContext) {
  if (process.env.TRACKFORGE_AUTH_PREVIEW_ENABLED !== 'true') return response(404, { error: 'Not found.' })
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    return response(200, { userId, progress: null, authOnly: true }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Track Forge authentication failed', error instanceof Error ? error.name : 'Unknown error')
    return response(500, { error: 'Track Forge authentication unavailable.' }, origin)
  }
}
app.http('trackForgeSession', {
  methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/session', handler: sessionHandler,
})

/** Azure Functions enforces the function key before invocation. No game client receives a key. */
export async function connectivityHandler(_request: HttpRequest, context: InvocationContext) {
  try {
    await checkPlayersConnectivity(getConfig())
    return response(200, { cosmos: 'ok' })
  } catch (error) {
    context.error('Track Forge Cosmos metadata probe failed', error instanceof Error ? error.name : 'Unknown error',
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '')
    return response(503, { cosmos: 'unavailable' })
  }
}
app.http('trackForgeConnectivity', {
  methods: ['GET'], authLevel: 'function', route: 'trackforge/diagnostics/cosmos', handler: connectivityHandler,
})
