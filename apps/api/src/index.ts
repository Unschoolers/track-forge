import './recordRoutes.js'
import './personalSync.js'
import { trackPreviewAllowed } from './trackRoutes.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { checkItemConnectivity } from './itemConnectivity.js'
import { changeProgress, initializeProgress, readProgress, checkPlayersConnectivity, commitVerifiedActivity } from './repository.js'
import { claimReward, equipPaint, equipOutfit, publicProgress, refreshProgress, requireRevision } from './progress.js'

import { decodeCasualActivity } from './verifiedActivity.js'
import { readSeasonalCatalog, seasonalStatus } from './seasonal.js'

function legacyImportAllowed(userId: string): boolean {
  return process.env.TRACKFORGE_LEGACY_IMPORT_ENABLED === 'true' &&
    (process.env.TRACKFORGE_LEGACY_IMPORT_USERS ?? '').split(',').map(id => id.trim()).includes(userId)
}

type Action = 'inventory' | 'initialize' | 'claim' | 'paint' | 'outfit' | 'events' | 'activity'
export function handler(action: Action) {
  return async (request: HttpRequest, context: InvocationContext) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(404, { error: 'Not found.' })
    if (action === 'events' && process.env.TRACKFORGE_EVENTS_ENABLED !== 'true') return response(404, { error: 'Not found.' })
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      const config = getConfig()
      const userId = await gameUser(request, config.googleClientId)
      const now = Date.now()
      if (action === 'events') {
        return response(200, { events: seasonalStatus(await readProgress(config, userId), readSeasonalCatalog(), now) }, origin)
      }
      let progress: Awaited<ReturnType<typeof readProgress>>
      if (action === 'inventory') progress = await readProgress(config, userId)
      else {
        const body = await readBody(request)
        if (action === 'initialize') {
          if (body.legacy !== undefined && !legacyImportAllowed(userId)) {
            throw new HttpError(403, 'Legacy import is not authorized for this account.')
          }
          progress = await initializeProgress(config, userId, now, body.legacy)
        } else if (action === 'activity') {
          progress = await commitVerifiedActivity(config, userId, now, decodeCasualActivity(body, now), true)
        } else progress = await changeProgress(config, userId, current => {
          if (action === 'claim') return claimReward(current, now, body)
          requireRevision(current, body)
          const refreshed = refreshProgress(current, now)
          return action === 'paint' ? equipPaint(refreshed, body) : equipOutfit(refreshed, body)
        })
      }
      return response(200, { userId, progress: progress ? publicProgress(refreshProgress(progress, now)) : null,
        ...(!progress && legacyImportAllowed(userId) ? { legacyImportAllowed: true } : {}),
        ...(trackPreviewAllowed(userId) ? { trackBackupsAllowed: true, ...(process.env.TRACKFORGE_RECORDS_ENABLED === 'true' ? { personalRecordsAllowed: true } : {}) } : {}) }, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Track Forge progression failed', error instanceof Error ? error.name : 'Unknown error')
      return response(500, { error: 'Track Forge progression unavailable.' }, origin)
    }
  }
}

for (const action of ['inventory', 'initialize', 'claim', 'paint', 'outfit', 'events', 'activity'] as const) {
  app.http('trackForge' + action, {
    methods: [action === 'inventory' || action === 'events' ? 'GET' : 'POST', 'OPTIONS'],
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
    return response(200, { userId, progress: null, authOnly: true,
      ...(process.env.TRACKFORGE_ENABLED === 'true' ? { inventoryEnabled: true } : {}) }, origin)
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

/** Operator-only synthetic item test. Azure enforces the function key. No
 * request body/subject is consumed, and no real player records are accessed. */
export async function itemConnectivityHandler(request: HttpRequest, context: InvocationContext) {
  if (request.method !== 'POST') return response(405, { error: 'Method not allowed.' })
  try {
    await checkItemConnectivity(getConfig())
    return response(200, { cosmos: 'ok', itemLifecycle: 'ok', containers: ['players', 'tracks', 'records', 'ghosts'] })
  } catch (error) {
    context.error('Track Forge synthetic item probe failed', error instanceof Error ? error.message : 'Unknown error')
    return response(503, { cosmos: 'unavailable', itemLifecycle: 'unavailable' })
  }
}
app.http('trackForgeItemConnectivity', {
  methods: ['POST'], authLevel: 'function', route: 'trackforge/diagnostics/cosmos-item', handler: itemConnectivityHandler,
})
