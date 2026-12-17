import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { InvocationContext } from '@azure/functions'
import { createAdminRouteHandler } from './adminRoute.js'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, readBody, response } from '../http/http.js'
import { readPaintHistoryPage, readProgress } from '../progression/repository.js'
import { readPlayerLastConnectedAt } from '../auth/playerPresence.js'
import { resolveChallengeRecipient, registeredPlayerName } from '../auth/playerNames.js'
import { PAINT_COLORS, PAINT_IDS, decodePaintInventory, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { publicProgress } from '../progression/progress.js'
import { normalizeDisplayName } from '../../../../src/domain/track/trackCreator.js'

function readOnlyProgress(progress: NonNullable<Awaited<ReturnType<typeof readProgress>>>) {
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
    monsterTruckSkin: progress.monsterTruckSkin ?? null,
    seasonalProgress: progress.seasonalProgress ?? [],
    racerCards: progress.racerCards ?? [],
    driverProgress: progress.driverProgress ?? null,
    avatarRewards: publicProgress(progress).avatarRewards ?? [],
  }
}

async function playerDetails(config: ReturnType<typeof getConfig>, id: string,
  stored: NonNullable<Awaited<ReturnType<typeof readProgress>>>, context: InvocationContext) {
  const progress = readOnlyProgress(stored)
  const [nameResult, presenceResult, historyResult] = await Promise.allSettled([
    registeredPlayerName(config, id),
    readPlayerLastConnectedAt(config, id),
    readPaintHistoryPage(config, id, (stored.paintSequence ?? 0) + 1, 5),
  ])
  if (nameResult.status === 'rejected') throw nameResult.reason
  let recentPaint: { type: string; at: number; delta: number }[] = []
  if (historyResult.status === 'fulfilled') {
    recentPaint = historyResult.value.items.map(transaction => ({ type: transaction.type, at: transaction.timestamp,
      delta: Object.values(transaction.delta).reduce((total, amount) => total + (amount ?? 0), 0) }))
  } else {
    logBackendException(context, 'Player lookup paint history enrichment unavailable.', historyResult.reason)
  }
  const presenceStatus = presenceResult.status === 'fulfilled' ? 'available' : 'unavailable'
  if (presenceResult.status === 'rejected')
    logBackendException(context, 'Player lookup presence enrichment unavailable.', presenceResult.reason)
  const enrichedProgress = { ...progress, lastConnectedAt: presenceResult.status === 'fulfilled' ? presenceResult.value : null,
    recentPaint, optionalData: { presence: presenceStatus, paintHistory: historyResult.status === 'fulfilled' ? 'available' : 'unavailable' } }
  return { displayName: nameResult.value, progress: enrichedProgress }
}

export const adminPlayersHandler = createAdminRouteHandler({
  methods: ['POST'],
  errorMessage: 'Player lookup unavailable.',
  handle: async (request, context, origin) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const body = await readBody(request, 1024)
    if (Object.keys(body).length !== 2 || (body.mode !== 'name' && body.mode !== 'id') || typeof body.value !== 'string')
      throw new HttpError(HTTP_STATUS.badRequest, 'Enter a player ID or exact display name.')
    const config = getConfig()
    let id: string
    if (body.mode === 'name') {
      const name = normalizeDisplayName(body.value)
      if (!name || name.toLowerCase() === 'track forge') throw new HttpError(HTTP_STATUS.badRequest, 'Enter a valid display name.')
      const resolved = await resolveChallengeRecipient(config, body.value)
      if (!resolved) return response(HTTP_STATUS.notFound, { error: 'Player not found.' }, origin)
      id = resolved
    } else {
      if (!/^[0-9]{1,128}$/.test(body.value)) throw new HttpError(HTTP_STATUS.badRequest, 'Enter a valid numeric player ID.')
      id = body.value
    }
    const stored = await readProgress(config, id)
    if (!stored) return response(HTTP_STATUS.notFound, { error: 'Player not found.' }, origin)
    const { displayName, progress } = await playerDetails(config, id, stored, context)
    return response(HTTP_STATUS.ok, { ...(body.mode === 'id' ? { id } : {}), displayName, progress }, origin)
  },
})

registerHttp('trackForgeAdminPlayers', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/players', handler: adminPlayersHandler })
