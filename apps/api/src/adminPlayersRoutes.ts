import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { HttpError, readBody, response } from './http.js'
import { readProgress } from './repository.js'
import { resolveChallengeRecipient, registeredPlayerName } from './playerNames.js'
import { PAINT_COLORS, PAINT_IDS, decodePaintInventory, paintTotal } from '../../../src/domain/progression/carPaint.js'
import { normalizeDisplayName } from '../../../src/domain/track/trackCreator.js'

function readOnlyProgress(progress: Awaited<ReturnType<typeof readProgress>>) {
  if (!progress) return null
  const inventory = decodePaintInventory(progress.ledger.inventory)
  if (!inventory || progress.ledger.balance !== paintTotal(inventory)) throw new Error('Invalid player inventory.')
  return {
    revision: progress.revision,
    activityWeek: progress.activityWeek,
    inventory: { balance: paintTotal(inventory), items: PAINT_IDS.map(color => ({ color, label: PAINT_COLORS[color].label, quantity: inventory[color] })) },
    paintGarage: progress.ledger.paintGarage ?? {},
    quests: { daily: progress.ledger.daily, weekly: progress.ledger.weekly },
    ownedOutfits: progress.ownedOutfits,
    equippedOutfits: progress.equippedOutfits ?? {},
    vintageSkin: progress.vintageSkin ?? null,
    seasonalProgress: progress.seasonalProgress ?? [],
    racerCards: progress.racerCards ?? [],
    driverProgress: progress.driverProgress ?? null,
  }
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
    if (Object.keys(body).length !== 2 || (body.mode !== 'name' && body.mode !== 'id') || typeof body.value !== 'string')
      throw new HttpError(400, 'Enter a player ID or exact display name.')
    const config = getConfig()
    let id: string
    if (body.mode === 'name') {
      const name = normalizeDisplayName(body.value)
      if (!name || name.toLowerCase() === 'track forge') throw new HttpError(400, 'Enter a valid display name.')
      const resolved = await resolveChallengeRecipient(config, body.value)
      if (!resolved) return response(404, { error: 'Player not found.' }, origin)
      id = resolved
    } else {
      if (!/^[0-9]{1,128}$/.test(body.value)) throw new HttpError(400, 'Enter a valid numeric player ID.')
      id = body.value
    }
    const stored = await readProgress(config, id)
    if (!stored) return response(404, { error: 'Player not found.' }, origin)
    const displayName = await registeredPlayerName(config, id)
    const progress = readOnlyProgress(stored)
    if (!progress) return response(404, { error: 'Player not found.' }, origin)
    return response(200, { ...(body.mode === 'id' ? { id } : {}), displayName, progress }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Admin player lookup failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Player lookup unavailable.' }, origin)
  }
}

app.http('trackForgeAdminPlayers', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/players', handler: adminPlayersHandler })
