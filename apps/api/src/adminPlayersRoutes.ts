import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { HttpError, readBody, response } from './http.js'
import { readProgress } from './repository.js'

function playerId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && /^[\w.-]+$/.test(value)
}

export async function adminPlayersHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(503, 'Cloud service temporarily unavailable.')
    const body = await readBody(request, 1024)
    if (Object.keys(body).length !== 1 || !playerId(body.id)) throw new HttpError(400, 'Enter a valid player ID.')
    const progress = await readProgress(getConfig(), body.id)
    if (!progress) return response(404, { error: 'Player progress not found.' }, origin)
    const { ledger, ownedOutfits, equippedOutfits, vintageSkin, revision, activityWeek,
      seasonalProgress, paintSequence, racerCards, driverProgress } = progress
    return response(200, { id: body.id, progress: { ledger, ownedOutfits, equippedOutfits,
      vintageSkin, revision, activityWeek, seasonalProgress, paintSequence, racerCards, driverProgress } }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Admin player lookup failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Player lookup unavailable.' }, origin)
  }
}

app.http('trackForgeAdminPlayers', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/players', handler: adminPlayersHandler })
