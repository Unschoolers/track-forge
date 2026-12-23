import { compatibleShopWallet, supportsLightTrails } from './shopCompatibility.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { gamePrincipal } from '../auth/auth.js'
import { eligibleChallengeAnnouncements } from '../admin/adminInboxStore.js'
import { resolveFeaturedPaintCar } from '../cups/featuredPaintResolution.js'
import { FORGE_PASS } from '../../../../src/domain/progression/forgePass.js'
import { announcementId } from '../../../../src/domain/progression/inbox.js'
import type { CarId } from '../../../../src/domain/carId.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { MAX_TRACK_CHARS } from '../tracks/trackBackup.js'
import { publicProgress, refreshProgress } from './progress.js'
import { ensurePaintLedger } from './repository.js'
import { progressionResponse } from './progressionResponse.js'
import { seasonAccess } from './seasonAccess.js'
import { requireRehearsalOwner } from './rehearsalOwner.js'
import { prepareRehearsalAction, type RehearsalAction } from './rehearsalActions.js'
import { changeRehearsal, closeRehearsal, readRehearsal, startRehearsal, type RehearsalRun } from './rehearsalStore.js'
import { decodeCareerStart, decodeCareerFinish, raceId } from './careerRaceCommands.js'
import { driverReceipt, emptyDriverProgress, finishDriverRace, issueDriverRace } from './driverProgress.js'
import { progressionHistory } from './progressionHistory.js'
import { readSeasonCardDates } from './seasonCardHistory.js'
import { claimRehearsalEvent, loadRehearsalEvents, rehearsalEventStatus } from './rehearsalEvents.js'

type ReadAction = 'inventory' | 'paint-history' | 'progression-history' | 'events' | 'driver-receipt'
type SpecialAction = 'start' | 'close' | 'initialize' | 'driver-start' | 'driver-finish' | 'event-claim'
type Action = RehearsalAction | ReadAction | SpecialAction
interface Scope { readonly config: ApiConfig; readonly userId: string; readonly runId: string; readonly now: number; readonly supportsBackgrounds: boolean }

function account(run: RehearsalRun, now: number, featured: CarId,
  receipts?: { transaction?: PaintTransaction; transactions?: readonly PaintTransaction[] }, supportsBackgrounds = false) {
  return { userId: run.userId, accountKind: 'registered', ownerPremium: true, rehearsalAvailable: true,
    rehearsal: { runId: run.runId, seasonId: run.seasonId, expiresAt: run.expiresAt },
    progress: publicProgress(refreshProgress(run.progress, now), featured, supportsBackgrounds), ...receipts }
}

async function scopedRead({ config, userId, runId, now }: Scope) {
  return readRehearsal(config, userId, runId, now)
}

async function scopedChange({ config, userId, runId, now }: Scope, change: (run: RehearsalRun) => RehearsalRun) {
  return changeRehearsal(config, userId, runId, change, now)
}

function paintHistory(run: RehearsalRun, raw: string | null) {
  const before = raw === null ? Number.MAX_SAFE_INTEGER : Number(raw)
  if (raw !== null && (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(before) || before < 2))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid paint history cursor.')
  const eligible = run.transactions.filter(transaction => transaction.sequence < before).slice().reverse()
  const items = eligible.slice(0, 25)
  const last = items.at(-1)
  return { items, ...(eligible.length > items.length && last ? { nextBefore: last.sequence } : {}) }
}

function careerReceipt(run: RehearsalRun, id: string) {
  const progress = run.progress.driverProgress
  const receipt = progress && driverReceipt(progress, id)
  if (!receipt) throw new HttpError(HTTP_STATUS.notFound, 'Rehearsal XP receipt not found.')
  return receipt
}

async function driverStart(scope: Scope, body: Record<string, unknown>) {
  const setup = await decodeCareerStart(body)
  const run = await scopedChange(scope, current => ({ ...current, progress: { ...current.progress,
    driverProgress: issueDriverRace(current.progress.driverProgress ?? emptyDriverProgress(), setup, scope.now) } }))
  const ticket = run.progress.driverProgress?.active
  if (!ticket) throw new Error('Rehearsal race authorization unavailable.')
  return { raceId: ticket.id }
}

async function driverFinish(scope: Scope, body: Record<string, unknown>) {
  const { id, finish } = decodeCareerFinish(body)
  const run = await scopedChange(scope, current => {
    const progress = current.progress.driverProgress ?? emptyDriverProgress()
    const next = finishDriverRace(progress, id, finish, scope.now)
    return next === progress ? current : { ...current, progress: { ...current.progress, driverProgress: next } }
  })
  return careerReceipt(run, id)
}

async function readAction(action: ReadAction, scope: Scope, request: HttpRequest) {
  const run = await scopedRead(scope)
  switch (action) {
    case 'inventory': return account(run, scope.now, await resolveFeaturedPaintCar(scope.config, scope.now), undefined, scope.supportsBackgrounds)
    case 'paint-history': return paintHistory(run, request.query.get('before'))
    case 'progression-history': {
      const seasonCardDates = await readSeasonCardDates(scope.config, run.progress, { testRunId: run.runId })
      return progressionHistory(run.progress, seasonCardDates ? { seasonCardDates } : {})
    }
    case 'events': return rehearsalEventStatus(run, await loadRehearsalEvents(scope.config, scope.userId, scope.now), scope.now)
    case 'driver-receipt': return careerReceipt(run, raceId(request.query.get('raceId')))
  }
}

async function actionResponse(action: RehearsalAction, scope: Scope, body: Record<string, unknown>) {
  const featured = await resolveFeaturedPaintCar(scope.config, scope.now)
  const race = typeof body.event === 'object' && body.event !== null && 'kind' in body.event && body.event.kind === 'race'
  const events = action === 'activity' ? await loadRehearsalEvents(scope.config, scope.userId, scope.now, race) : undefined
  const command = prepareRehearsalAction(action, body, { now: scope.now, featured, ...(events ? { events } : {}) })
  const run = await scopedChange(scope, command.change)
  return account(run, scope.now, featured, command.receipts?.(run), scope.supportsBackgrounds)
}

async function eventClaim(scope: Scope, request: HttpRequest, body: Record<string, unknown>) {
  const eventId = request.params.eventId
  if (!announcementId(eventId) || Object.keys(body).length !== 0) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid event claim.')
  const current = await scopedRead(scope)
  const received = current.transactions.some(entry => entry.id === `paint:event:${eventId}`)
  const events = received ? [] : await eligibleChallengeAnnouncements(scope.config, scope.userId, scope.now)
  const run = await scopedChange(scope, state => claimRehearsalEvent(state, eventId, events, scope.now))
  const transaction = run.transactions.find(entry => entry.id === `paint:event:${eventId}`)
  if (!transaction) throw new Error('Missing rehearsal event receipt.')
  const featured = await resolveFeaturedPaintCar(scope.config, scope.now)
  const event = run.progress.liveEventProgress?.find(entry => entry.id === eventId && entry.claimed)
  return { progress: publicProgress(refreshProgress(run.progress, scope.now), featured, scope.supportsBackgrounds), transaction, ...(event ? { event } : {}) }
}

async function liveAccount({ config, userId, now, supportsBackgrounds }: Scope) {
  const principal = { userId, kind: 'registered' as const }
  const progress = await ensurePaintLedger(config, userId, now)
  const featured = await resolveFeaturedPaintCar(config, now)
  return { ...progressionResponse(principal, { progress }, now, featured, { supportsBackgrounds }), ...await seasonAccess(config, principal, now, supportsBackgrounds) }
}

const readActions = ['inventory', 'paint-history', 'progression-history', 'events', 'driver-receipt'] as const
const mutationActions = ['activity', 'advance', 'claim', 'driver-claim', 'paint', 'paint-convert', 'outfit', 'avatar', 'season-background',
  'card-reveal', 'forge-pass/spin', 'forge-pass/spin-batch'] as const

function isReadAction(action: Action): action is ReadAction {
  return readActions.some(candidate => candidate === action)
}

async function dispatch(action: Action, scope: Scope, request: HttpRequest) {
  if (isReadAction(action)) return readAction(action, scope, request)
  const body = await readBody(request, action === 'driver-start' ? MAX_TRACK_CHARS * 2 + 1024 : undefined)
  switch (action) {
    case 'start': {
      const run = await startRehearsal(scope.config, scope.userId, scope.now)
      return account(run, scope.now, await resolveFeaturedPaintCar(scope.config, scope.now), undefined, scope.supportsBackgrounds)
    }
    case 'close':
      await closeRehearsal(scope.config, scope.userId, scope.runId, scope.now)
      return liveAccount(scope)
    case 'initialize': return readAction('inventory', scope, request)
    case 'driver-start': return driverStart(scope, body)
    case 'driver-finish': return driverFinish(scope, body)
    case 'event-claim': return eventClaim(scope, request, body)
    default: return actionResponse(action, scope, body)
  }
}

/** The separate route namespace has no fallback to normal progression. Even
 * stale client requests cannot mutate live storage after close or launch. */
export function rehearsalHandler(action: Action) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
      if (request.method !== (isReadAction(action) ? 'GET' : 'POST')) throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      const config = getConfig()
      const principal = await gamePrincipal(request, config.googleClientId)
      await requireRehearsalOwner(config, principal)
      const runId = request.params.runId ?? ''
      const now = Date.now()
      const supportsBackgrounds = request.query.get('backgrounds') === '1'
      if (action === 'season-background' && !supportsBackgrounds) throw new HttpError(HTTP_STATUS.upgradeRequired, 'Update the game to select season backgrounds.')
      const result = await dispatch(action, { config, userId: principal.userId, runId, now, supportsBackgrounds }, request)
      if (action !== 'close' && Date.now() >= FORGE_PASS.startsAt)
        throw new HttpError(HTTP_STATUS.conflict, 'Season rehearsal ended.')
      const body = !supportsLightTrails(request) && 'progress' in result && result.progress
        ? { ...result, progress: { ...result.progress, shop: compatibleShopWallet(result.progress.shop, false) } } : result
      return response(HTTP_STATUS.ok, body, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Season rehearsal unavailable', error)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Season rehearsal unavailable.' }, origin)
    }
  }
}

for (const action of ['start', 'close', 'initialize', 'driver-start', 'driver-finish', 'event-claim', ...readActions, ...mutationActions] as const) {
  registerHttp(`trackForgeRehearsal_${action.replaceAll('/', '_').replaceAll('-', '_')}`, {
    methods: [isReadAction(action) ? 'GET' : 'POST', 'OPTIONS'], authLevel: 'anonymous',
    route: action === 'start' ? 'trackforge/rehearsal/start' : action === 'event-claim'
      ? 'trackforge/rehearsal/{runId}/events/{eventId}/claim' : `trackforge/rehearsal/{runId}/${action}`,
    handler: rehearsalHandler(action),
  })
}
