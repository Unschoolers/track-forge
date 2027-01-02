import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { InvocationContext } from '@azure/functions'
import { createAdminRouteHandler } from './adminRoute.js'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, readBody, response } from '../http/http.js'
import { readPaintHistoryPage, readProgress } from '../progression/repository.js'
import type { DriverProgress } from '../progression/driverProgress.js'
import { readPlayerLastConnectedAt } from '../auth/playerPresence.js'
import { registeredPlayerName } from '../auth/playerNames.js'
import { giftRecipientToken, resolveGiftRecipient } from './adminGiftRecipient.js'
import { PAINT_COLORS, PAINT_IDS, decodePaintInventory, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { publicProgress } from '../progression/progress.js'
import { isSupportBinding, supportBinding } from './adminSupportRecipient.js'

function readOnlyDriverProgress(progress: DriverProgress | undefined) {
  if (!progress?.active) return progress ?? null
  const { id: _ticketId, ...active } = progress.active
  return { ...progress, active }
}

type StoredProgress = NonNullable<Awaited<ReturnType<typeof readProgress>>>

function playerAppearance(progress: StoredProgress) {
  return {
    ownedOutfits: progress.ownedOutfits,
    equippedOutfits: progress.equippedOutfits ?? {},
    ...(progress.profileAvatarId === undefined ? {} : { profileAvatarId: progress.profileAvatarId }),
    vintageSkin: progress.vintageSkin ?? null,
    monsterTruckSkin: progress.monsterTruckSkin ?? null,
    sleighSkin: progress.sleighSkin ?? null,
  }
}

function readOnlyProgress(progress: StoredProgress) {
  const inventory = decodePaintInventory(progress.ledger.inventory)
  if (!inventory || progress.ledger.balance !== paintTotal(inventory)) throw new Error('Invalid player inventory.')
  return {
    revision: progress.revision,
    activityWeek: progress.activityWeek,
    inventory: { balance: paintTotal(inventory), items: PAINT_IDS.map(color => ({ color, label: PAINT_COLORS[color].label, quantity: inventory[color] })) },
    paintGarage: progress.ledger.paintGarage ?? {},
    ...(progress.shop === undefined ? {} : { shop: progress.shop }),
    quests: { daily: progress.ledger.daily, weekly: progress.ledger.weekly },
    ...playerAppearance(progress),
    seasonalProgress: progress.seasonalProgress ?? [],
    racerCards: progress.racerCards ?? [],
    driverProgress: readOnlyDriverProgress(progress.driverProgress),
    avatarRewards: publicProgress(progress).avatarRewards ?? [],
  }
}

async function playerDetails(config: ReturnType<typeof getConfig>, id: string,
  stored: StoredProgress, context: InvocationContext) {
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

const MAX_LOOKUP_CHARS = 1_024

function parseLookup(body: Record<string, unknown>) {
  const { mode, value, binding } = body
  if (Object.keys(body).some(key => !['mode', 'value', 'binding'].includes(key)) ||
      (mode !== 'name' && mode !== 'id') || typeof value !== 'string' || (binding !== undefined && !isSupportBinding(binding)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Enter a player ID or exact display name.')
  return { mode, value, binding }
}

export const adminPlayersHandler = createAdminRouteHandler({
  methods: ['POST'],
  errorMessage: 'Player lookup unavailable.',
  handle: async (request, context, origin) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const { mode, value, binding } = parseLookup(await readBody(request, MAX_LOOKUP_CHARS))
    const config = getConfig()
    const id = await resolveGiftRecipient(config, mode, value)
    if (binding !== undefined && (!id || binding !== supportBinding(id)))
      throw new HttpError(HTTP_STATUS.conflict, 'Player lookup changed. Start a new search.')
    if (!id) return response(HTTP_STATUS.notFound, { error: 'Player not found.' }, origin)
    const stored = await readProgress(config, id)
    if (!stored) return response(HTTP_STATUS.notFound, { error: 'Player not found.' }, origin)
    if (stored.accountDeletionRequestedAt !== undefined) throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
    const { displayName, progress } = await playerDetails(config, id, stored, context)
    return response(HTTP_STATUS.ok, { ...(mode === 'id' ? { id } : {}), displayName, progress, binding: supportBinding(id), giftRecipientToken: giftRecipientToken(id) }, origin)
  },
})

registerHttp('trackForgeAdminPlayers', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/players', handler: adminPlayersHandler })
