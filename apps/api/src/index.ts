import './accountDeletionRoutes.js'
import { accountDeletionEnabled } from './accountDeletionStore.js'
import './deviceSessionRoutes.js'
import './playerNameRoutes.js'
import './recordRoutes.js'
import { rankedSubmissionEnabled } from './publicRankedRoutes.js'
import './cupLeaderboardRoutes.js'
import './rewardRoutes.js'
import './inboxRoutes.js'
import './trackChallengeRoutes.js'
import './friendRoutes.js'
import { friendsEnabled } from './friendService.js'
import { trackChallengesEnabled } from './trackChallengeStore.js'
import './personalSync.js'
import './trackRoutes.js'
import './trackMarketplaceRoutes.js'
import './adminReviewRoutes.js'
import './adminFeatureLabRoutes.js'
import './adminInboxRoutes.js'
import { isFeatureLabOwner } from './adminIdentity.js'
import { registerPaintEconomyRoutes } from './paintEconomyRoutes.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { checkItemConnectivity, itemConnectivityContainers } from './itemConnectivity.js'
import type { PaintTransaction } from '../../../src/domain/progression/paintTransaction.js'
import { changeProgressWithReceipt, ensurePaintLedger, listPaintTransactions, initializeProgress, readProgress, checkPlayersConnectivity, commitVerifiedActivity } from './repository.js'
import { acknowledgeRacerCard, claimReward, decodeQuestClaim, equipPaint, equipOutfit, publicProgress, refreshProgress, requireRevision } from './progress.js'

import { decodeCasualActivity } from './verifiedActivity.js'
import { readSeasonalCatalog, seasonalStatus } from './seasonal.js'

type Action = 'inventory' | 'initialize' | 'claim' | 'paint' | 'outfit' | 'events' | 'activity' | 'paint-history' | 'card-reveal'
export function handler(action: Action) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(503, { error: 'Cloud service temporarily unavailable.' }, origin)
      const config = getConfig()
      const userId = await gameUser(request, config.googleClientId)
      const now = Date.now()
      if (action === 'events') {
        return response(200, { events: seasonalStatus(await readProgress(config, userId), readSeasonalCatalog(), now) }, origin)
      }
      if (action === 'paint-history') {
        const raw = request.query.get('before')
        const before = raw === null ? undefined : Number(raw)
        if (raw !== null && (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(before) || (before ?? 0) < 2)) throw new HttpError(400, 'Invalid paint history cursor.')
        return response(200, await listPaintTransactions(config, userId, now, before), origin)
      }
      let transaction: PaintTransaction | undefined
      let progress: Awaited<ReturnType<typeof readProgress>>
      if (action === 'inventory') progress = await ensurePaintLedger(config, userId, now)
      else {
        const body = await readBody(request)
        if (action === 'initialize') {
          // Existing cloud balances survive; unsigned device wallets cannot enter the new economy.
          if (body.legacy !== undefined && !await readProgress(config, userId)) throw new HttpError(400, 'Offline inventory imports are closed.')
          await initializeProgress(config, userId, now)
          progress = await ensurePaintLedger(config, userId, now)
        } else if (action === 'activity') {
          if (body.economyProtocol !== 1) throw new HttpError(426, 'Update Track Forge to earn online missions.')
          progress = await commitVerifiedActivity(config, userId, now, decodeCasualActivity(body, now), true)
        } else if (action === 'card-reveal') {
          progress = (await changeProgressWithReceipt(config, userId, current => acknowledgeRacerCard(current, body), undefined, now)).progress
        } else if (action === 'claim') {
          const claim = decodeQuestClaim(body)
          const result = await changeProgressWithReceipt(config, userId, current => claimReward(current, now, claim),
            { type: 'quest-reward', sourceId: 'quest:' + claim.period + ':' + claim.periodId + ':' + claim.reward }, now)
          progress = result.progress
          transaction = result.transaction
        } else {
          const result = await changeProgressWithReceipt(config, userId, current => {
            requireRevision(current, body)
            const refreshed = refreshProgress(current, now)
            return action === 'paint' ? equipPaint(refreshed, body) : equipOutfit(refreshed, body)
          }, undefined, now)
          progress = result.progress
          transaction = result.transaction
        }
      }
      return response(200, { userId, progress: progress ? publicProgress(refreshProgress(progress, now)) : null,
        ...(isFeatureLabOwner(userId) ? { featureLab: true } : {}),
        ...(transaction ? { transaction } : {}),
        trackBackupsAllowed: true, personalRecordsAllowed: true, inboxAllowed: true, ...(trackChallengesEnabled() ? { trackChallengesAllowed: true } : {}), ...(friendsEnabled() ? { friendsAllowed: true } : {}), ...(rankedSubmissionEnabled() ? { rankedRacingAllowed: true } : {}), ...(accountDeletionEnabled() ? { accountDeletionAllowed: true } : {}) }, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Track Forge progression failed', error instanceof Error ? error.name : 'Unknown error')
      return response(500, { error: 'Track Forge progression unavailable.' }, origin)
    }
  }
}

for (const action of ['inventory', 'initialize', 'claim', 'paint', 'outfit', 'events', 'activity', 'paint-history', 'card-reveal'] as const) {
  app.http('trackForge' + action, {
    methods: [action === 'inventory' || action === 'events' || action === 'paint-history' ? 'GET' : 'POST', 'OPTIONS'],
    authLevel: 'anonymous', route: 'trackforge/' + action, handler: handler(action),
  })
}

/** Backward-compatible session discovery; never reads or mutates inventory. */
export async function sessionHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(503, { error: 'Cloud service temporarily unavailable.' }, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    return response(200, { userId, progress: null, authOnly: true,
      inventoryEnabled: true, inboxAllowed: true, ...(trackChallengesEnabled() ? { trackChallengesAllowed: true } : {}), ...(friendsEnabled() ? { friendsAllowed: true } : {}), ...(accountDeletionEnabled() ? { accountDeletionAllowed: true } : {}), ...(process.env.TRACKFORGE_SESSIONS_ENABLED === 'true' ? { deviceSessionsEnabled: true } : {}) }, origin)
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
    return response(200, { cosmos: 'ok', itemLifecycle: 'ok', containers: itemConnectivityContainers() })
  } catch (error) {
    context.error('Track Forge synthetic item probe failed', error instanceof Error ? error.message : 'Unknown error')
    return response(503, { cosmos: 'unavailable', itemLifecycle: 'unavailable' })
  }
}
app.http('trackForgeItemConnectivity', {
  methods: ['POST'], authLevel: 'function', route: 'trackforge/diagnostics/cosmos-item', handler: itemConnectivityHandler,
})

registerPaintEconomyRoutes()
