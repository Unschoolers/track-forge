import { GAME_NAME } from '../../../src/domain/gameBrand.js'
import { registerHttp } from './infrastructure/monitoredFunctions.js'
import { logBackendException } from './infrastructure/backendException.js'
import { HTTP_STATUS } from './http/httpStatus.js'
import './admin/adminPlayersRoutes.js'
import './arcade/gameRoutes.js'
import './arcade/adminRoutes.js'
import './admin/adminRewardProvenanceRoutes.js'
import './admin/adminGiftRoutes.js'
import './admin/adminGiftCatalogRoutes.js'
import './admin/adminAccountCreationRoutes.js'
import './admin/races/adminRaceRoutes.js'
import './admin/adminHealthRoutes.js'
import './admin/operations/incidentRoutes.js'
import './admin/operations/cupVerificationRecoveryRoutes.js'
import './admin/adminAnalyticsRoutes.js'
import './admin/drivingAnalyticsTimer.js'
import './admin/tuningAnalyticsTimer.js'
import './admin/adminMarketRoutes.js'
import './progression/driverRaceRoutes.js'
import './progression/driverDriftRoutes.js'
import './progression/drivingTimeRoutes.js'
import './auth/clientVersionRoutes.js'
import type { CarId } from '../../../src/domain/carId.js'
import { resolveFeaturedPaintCar } from './cups/featuredPaintResolution.js'
import { claimDriverLevel } from './progression/driverProgressRepository.js'
import { claimForgeSpin, claimForgeSpinBatch } from './progression/forgeSpin.js'
import { progressionHistory } from './progression/progressionHistory.js'
import { readOutfitHistory } from './progression/outfitHistory.js'
import { readSeasonCardDates } from './progression/seasonCardHistory.js'
import './account/accountDeletionRoutes.js'
import './account/guestCleanupTimer.js'
import './dialogue/racerDialogueMemoryRoutes.js'
import { accountDeletionEnabled } from './account/accountDeletionStore.js'
import './auth/deviceSessionRoutes.js'
import './auth/emailOtpRoutes.js'
import './auth/guestSessionRoutes.js'
import './auth/guestLinkRoutes.js'
import './auth/playerNameRoutes.js'
import './racing/recordRoutes.js'
import './cups/cupLeaderboardRoutes.js'
import './cups/seasonChampionshipRoutes.js'
import './cups/weeklyCupConfigurationRoutes.js'
import './cups/cupRacerPreviewRoutes.js'
import './cups/weeklyCupCourseRoutes.js'
import './cups/cupPracticeRoutes.js'
import './cups/cupOfficialAttemptRoutes.js'
import './cups/rehearsalCupRoutes.js'
import './progression/rewardRoutes.js'
import './social/inboxRoutes.js'
import './progression/giftRoutes.js'
import './admin/shopConfigRoutes.js'
import './progression/shopRoutes.js'
import './billing/routes.js'
import './billing/adminRoutes.js'
import './social/trackChallengeRoutes.js'
import './social/friendRoutes.js'
import './tracks/personalSync.js'
import './migrations/migrationRoutes.js'
import './tracks/trackRoutes.js'
import './marketplace/trackMarketplaceRoutes.js'
import './admin/adminReviewRoutes.js'
import './admin/adminInboxRoutes.js'
import './notifications/notificationRoutes.js'
import './notifications/notificationTimer.js'
import './notifications/gameEventTimer.js'
import './progression/liveEventRoutes.js'
import './admin/adminSessionRoutes.js'
import './admin/adminPlayerSupportRoutes.js'
import './admin/adminActionHistoryRoutes.js'
import './admin/cups/adminCupDraftRoutes.js'
import './admin/cups/cupOptimizationTimer.js'
import './admin/cups/adminCupCalendarRoutes.js'
import './admin/cups/adminCupAdvanceRoutes.js'
import './cups/automaticCupScheduleTimer.js'
import './cups/cupVerifiedRecoveryTimer.js'
import { syncSeasonBackground } from './progression/seasonBackgroundProgress.js'
import { equipSeasonBackground } from './progression/seasonBackgroundOwnership.js'
import { seasonAccess } from './progression/seasonAccess.js'
import { supportsLightTrails } from './progression/shopCompatibility.js'
import { progressionResponse, type ProgressResponse } from './progression/progressionResponse.js'
import './progression/rehearsalRoutes.js'
import './progression/economyDailyRoutes.js'
import { registerPaintEconomyRoutes } from './progression/paintEconomyRoutes.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, readBody, response } from './http/http.js'
import { gamePrincipal } from './auth/auth.js'
import { getConfig, type ApiConfig } from './infrastructure/config.js'
import { checkItemConnectivity, itemConnectivityContainers, ItemConnectivityFailure } from './infrastructure/itemConnectivity.js'
import { changeProgressWithReceipt, ensurePaintLedger, listPaintTransactions, initializeProgress, readProgress, checkPlayersConnectivity, commitVerifiedActivity } from './progression/repository.js'
import { acceptCommunityPolicy, acknowledgeRacerCard, claimReward, decodeQuestClaim, decodePaintConversion, exchangePaint, equipPaint, equipOutfit, equipProfileAvatar, refreshProgress, requireRevision } from './progression/progress.js'

import { decodeCasualActivity } from './progression/verifiedActivity.js'
import { readSeasonalCatalog, seasonalStatus } from './progression/seasonal.js'
import { eligibleChallengeAnnouncements } from './admin/adminInboxStore.js'
import { liveEventStatus } from './progression/liveChallengeProgress.js'

type Action = 'inventory' | 'initialize' | 'claim' | 'paint' | 'paint-convert' | 'outfit' | 'avatar' | 'season-background' | 'events' | 'activity' | 'paint-history' | 'progression-history' | 'card-reveal' | 'driver-claim' | 'accept-community-policy' | 'forge-pass/spin' | 'forge-pass/spin-batch'

async function resolveProgress(action: Exclude<Action, 'events' | 'paint-history' | 'progression-history'>, request: HttpRequest,
  config: ApiConfig, userId: string, context: { now: number; featured: CarId; body?: Record<string, unknown> }): Promise<ProgressResponse> {
  const { now, featured } = context
  if (action === 'inventory') return { progress: await ensurePaintLedger(config, userId, now) }
  const body = context.body ?? await readBody(request)
  switch (action) {
    case 'initialize':
      // Existing cloud balances survive; unsigned device wallets cannot enter the new economy.
      if (body.legacy !== undefined && !await readProgress(config, userId)) throw new HttpError(HTTP_STATUS.badRequest, 'Offline inventory imports are closed.')
      await initializeProgress(config, userId, now)
      return { progress: await ensurePaintLedger(config, userId, now) }
    case 'activity':
      if (body.economyProtocol !== 1) throw new HttpError(HTTP_STATUS.upgradeRequired, `Update ${GAME_NAME} to earn online missions.`)
      return { progress: await commitVerifiedActivity(config, userId, now, decodeCasualActivity(body, now), true) }
    case 'accept-community-policy':
      return { progress: (await changeProgressWithReceipt(config, userId, current => acceptCommunityPolicy(current, body.policyVersion, now), undefined, now)).progress }
    case 'card-reveal':
      return { progress: (await changeProgressWithReceipt(config, userId, current => acknowledgeRacerCard(current, body), undefined, now)).progress }
    case 'claim': {
      const claim = decodeQuestClaim(body)
      return changeProgressWithReceipt(config, userId, current => claimReward(current, now, claim, featured),
        { type: 'quest-reward', sourceId: `quest:${claim.period}:${claim.periodId}:${claim.reward}` }, now)
    }
    case 'driver-claim':
      return claimDriverLevel(config, userId, body.level, now, featured)
    case 'forge-pass/spin':
      return claimForgeSpin(config, userId, body, now, featured)
    case 'forge-pass/spin-batch':
      return claimForgeSpinBatch(config, userId, body, now, featured)
    case 'paint-convert': {
      const command = decodePaintConversion(body)
      return changeProgressWithReceipt(config, userId, current => exchangePaint(current, command),
        { type: 'paint-conversion', sourceId: command.sourceId }, now)
    }
    case 'season-background':
      return changeProgressWithReceipt(config, userId, current => {
        requireRevision(current, body)
        return equipSeasonBackground(current, body)
      }, undefined, now)
    case 'paint':
    case 'outfit':
    case 'avatar':
      return changeProgressWithReceipt(config, userId, current => {
        requireRevision(current, body)
        const refreshed = refreshProgress(current, now)
        return action === 'paint' ? equipPaint(refreshed, body) : action === 'avatar' ? equipProfileAvatar(refreshed, body) : equipOutfit(refreshed, body)
      }, undefined, now)
  }
}

function paintHistoryCursor(request: HttpRequest): number | undefined {
  const raw = request.query.get('before')
  const before = raw === null ? undefined : Number(raw)
  if (raw !== null && (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(before) || (before ?? 0) < 2)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid paint history cursor.')
  return before
}

function paintHistoryVersion(request: HttpRequest): 1 | 2 {
  const versions = request.query.getAll('v')
  if (!versions.length || (versions.length === 1 && versions[0] === '1')) return 1
  if (versions.length === 1 && versions[0] === '2') return 2
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid paint history version.')
}

async function readPlayerProgressionHistory(config: ApiConfig, userId: string) {
  const progress = await readProgress(config, userId)
  const [outfits, seasonCardDates] = await Promise.all([
    readOutfitHistory(config, progress), readSeasonCardDates(config, progress),
  ])
  return progressionHistory(progress, { ...outfits, ...(seasonCardDates ? { seasonCardDates } : {}) })
}

const REGISTERED_ONLY_ACTIONS = new Set<Action>(['avatar', 'accept-community-policy', 'forge-pass/spin', 'forge-pass/spin-batch'])

async function authorizedBody(principal: Awaited<ReturnType<typeof gamePrincipal>>, action: Action,
  request: HttpRequest): Promise<Record<string, unknown> | undefined> {
  if (action === 'season-background' && request.query.get('backgrounds') !== '1')
    throw new HttpError(HTTP_STATUS.upgradeRequired, 'Update the game to select season backgrounds.')
  if (principal.kind !== 'guest') return undefined
  if (REGISTERED_ONLY_ACTIONS.has(action)) throw new HttpError(HTTP_STATUS.forbidden, 'Secure your account to use this feature.')
  if (action !== 'outfit') return undefined
  const body = await readBody(request)
  if (typeof body.car !== 'string' || body.outfitId !== `${body.car}:stock-vehicle`)
    throw new HttpError(HTTP_STATUS.forbidden, 'Secure your account to use this feature.')
  return body
}

export function handler(action: Action) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
      const config = getConfig()
      const principal = await gamePrincipal(request, config.googleClientId)
      const { userId } = principal
      const body = await authorizedBody(principal, action, request)
      const now = Date.now()
      if (action === 'events') {
        const progress = await readProgress(config, userId)
        const liveEvents = await eligibleChallengeAnnouncements(config, userId, now)
        return response(HTTP_STATUS.ok, { events: seasonalStatus(progress, readSeasonalCatalog(), now),
          liveEvents: liveEventStatus(progress, liveEvents) }, origin)
      }
      if (action === 'paint-history') {
        return response(HTTP_STATUS.ok, await listPaintTransactions(config, userId, now, paintHistoryCursor(request), paintHistoryVersion(request)), origin)
      }
      if (action === 'progression-history') {
        return response(HTTP_STATUS.ok, await readPlayerProgressionHistory(config, userId), origin)
      }
      const featured = await resolveFeaturedPaintCar(config, now)
      const resolved = await resolveProgress(action, request, config, userId, { now, featured, ...(body ? { body } : {}) })
      const result = action === 'inventory' || action === 'initialize'
        ? { ...resolved, progress: await syncSeasonBackground(config, resolved.progress, now) } : resolved
      const supportsBackgrounds = request.query.get('backgrounds') === '1'
      const access = await seasonAccess(config, principal, now, supportsBackgrounds, result.progress)
      return response(HTTP_STATUS.ok, { ...progressionResponse(principal, result, now, featured, { supportsBackgrounds, expandedShop: supportsLightTrails(request) }), ...access }, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Track Forge progression failed', error)
      return response(HTTP_STATUS.internalServerError, { error: 'Game progression unavailable.' }, origin)
    }
  }
}

registerHttp('trackForgePassSpin', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/forge-pass/spin', handler: handler('forge-pass/spin'),
})
registerHttp('trackForgePassSpinBatch', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/forge-pass/spin-batch', handler: handler('forge-pass/spin-batch'),
})

for (const action of ['inventory', 'initialize', 'claim', 'paint', 'paint-convert', 'outfit', 'avatar', 'season-background', 'events', 'activity', 'paint-history', 'progression-history', 'card-reveal', 'driver-claim', 'accept-community-policy'] as const) {
  registerHttp(`trackForge${action}`, {
    methods: [action === 'inventory' || action === 'events' || action === 'paint-history' || action === 'progression-history' ? 'GET' : 'POST', 'OPTIONS'],
    authLevel: 'anonymous', route: `trackforge/${action}`, handler: handler(action),
  })
}

/** Backward-compatible session discovery; never reads or mutates inventory. */
export async function sessionHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    const config = getConfig()
    const principal = await gamePrincipal(request, config.googleClientId)
    const { userId, kind } = principal
    const access = await seasonAccess(config, principal, Date.now(), request.query.get('backgrounds') === '1')
    const registered = kind === 'registered'
    return response(HTTP_STATUS.ok, { userId, accountKind: kind, progress: null, authOnly: true, ...access,
      inventoryEnabled: true, inboxAllowed: registered, trackChallengesAllowed: registered, friendsAllowed: registered, ...(accountDeletionEnabled() ? { accountDeletionAllowed: true } : {}), ...(process.env.TRACKFORGE_SESSIONS_ENABLED === 'true' ? { deviceSessionsEnabled: true } : {}) }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Track Forge authentication failed', error)
    return response(HTTP_STATUS.internalServerError, { error: 'Sign-in unavailable.' }, origin)
  }
}
registerHttp('trackForgeSession', {
  methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/session', handler: sessionHandler,
})

/** Azure Functions enforces the function key before invocation. No game client receives a key. */
export async function connectivityHandler(_request: HttpRequest, context: InvocationContext) {
  try {
    await checkPlayersConnectivity(getConfig())
    return response(HTTP_STATUS.ok, { cosmos: 'ok' })
  } catch (error) {
    logBackendException(context, 'Track Forge Cosmos metadata probe failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { cosmos: 'unavailable' })
  }
}
registerHttp('trackForgeConnectivity', {
  methods: ['GET'], authLevel: 'function', route: 'trackforge/diagnostics/cosmos', handler: connectivityHandler,
})

/** Operator-only synthetic item test. Azure enforces the function key. No
 * request body/subject is consumed, and no real player records are accessed. */
export async function itemConnectivityHandler(request: HttpRequest, context: InvocationContext) {
  if (request.method !== 'POST') return response(HTTP_STATUS.methodNotAllowed, { error: 'Method not allowed.' })
  try {
    await checkItemConnectivity(getConfig())
    return response(HTTP_STATUS.ok, { cosmos: 'ok', itemLifecycle: 'ok', containers: itemConnectivityContainers() })
  } catch (error) {
    logBackendException(context, 'Track Forge synthetic item probe failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { cosmos: 'unavailable', itemLifecycle: 'unavailable',
      ...(error instanceof ItemConnectivityFailure ? { diagnostic: error.diagnostics() } : {}) })
  }
}
registerHttp('trackForgeItemConnectivity', {
  methods: ['POST'], authLevel: 'function', route: 'trackforge/diagnostics/cosmos-item', handler: itemConnectivityHandler,
})

registerPaintEconomyRoutes()

import './admin/contentStudioRoutes.js'
import './admin/racerRigRoutes.js'
import './admin/publicRacerRigRoutes.js'

import './admin/racerRoutes.js'
import './admin/racerPersonalityRoutes.js'
import './admin/seasonCardFramingRoutes.js'
import './admin/seasons/routes.js'
import './cups/vehicleArtworkRoute.js'
import './cups/vehicleSkinCatalogRoute.js'

