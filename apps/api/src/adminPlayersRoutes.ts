import { app } from '@azure/functions'
import { createAdminRouteHandler } from './adminRoute.js'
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

export const adminPlayersHandler = createAdminRouteHandler({
  methods: ['POST'],
  errorMessage: 'Player lookup unavailable.',
  handle: async (request, _context, origin) => {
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
  },
})

app.http('trackForgeAdminPlayers', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/players', handler: adminPlayersHandler })
