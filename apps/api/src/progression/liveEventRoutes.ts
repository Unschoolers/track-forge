import { supportsLightTrails } from './shopCompatibility.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { CLAIM_GRACE_MS, eventEndsAt } from '../../../../src/domain/progression/liveChallenge.js'
import { announcementId } from '../../../../src/domain/progression/inbox.js'
import { gameUser } from '../auth/auth.js'
import { resolveFeaturedPaintCar } from '../cups/featuredPaintResolution.js'
import { getConfig } from '../infrastructure/config.js'
import { eligibleChallengeAnnouncements } from '../admin/adminInboxStore.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { claimLiveEventReward, readPaintTransaction, readProgress } from './repository.js'
import { publicProgress, refreshProgress } from './progress.js'

async function claimEvent(request: HttpRequest, origin: string | undefined) {
  const eventId = request.params.eventId
  if (!announcementId(eventId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid live event ID.')
  const body = await readBody(request, 1024)
  if (Object.keys(body).length) throw new HttpError(HTTP_STATUS.badRequest, 'Live event claims do not accept client reward data.')
  const config = getConfig()
  const userId = await gameUser(request, config.googleClientId)
  const now = Date.now()
  const featured = await resolveFeaturedPaintCar(config, now)
  const existing = await readPaintTransaction(config, userId, `paint:event:${eventId}`)
  if (existing) {
    if (existing.type !== 'live-event-reward' || existing.sourceId !== `event:${eventId}`) throw new HttpError(HTTP_STATUS.conflict, 'Live event receipt mismatch.')
    const progress = await readProgress(config, userId)
    if (!progress) throw new Error('Live event claim progress unavailable.')
    const event = progress.liveEventProgress?.find(item => item.id === eventId && item.claimed)
    return response(HTTP_STATUS.ok, { ...(event ? { event } : {}), transaction: existing,
      progress: publicProgress(refreshProgress(progress, now), featured, request.query.get('backgrounds') === '1', supportsLightTrails(request)) }, origin)
  }
  const event = (await eligibleChallengeAnnouncements(config, userId, now)).find(candidate => candidate.id === eventId)
  if (!event) throw new HttpError(HTTP_STATUS.notFound, 'Live event unavailable.')
  if (now > eventEndsAt(event) + CLAIM_GRACE_MS) throw new HttpError(HTTP_STATUS.conflict, 'Live event claim window expired.')
  const result = await claimLiveEventReward(config, userId, event, now)
  return response(HTTP_STATUS.ok, { event: result.event, transaction: result.transaction,
    progress: publicProgress(refreshProgress(result.progress, now), featured, request.query.get('backgrounds') === '1', supportsLightTrails(request)) }, origin)
}

export async function liveEventClaimHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    return await claimEvent(request, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Track Forge live event claim failed', error)
    return response(HTTP_STATUS.internalServerError, { error: 'Live event claim unavailable.' }, origin)
  }
}

registerHttp('trackForgeLiveEventClaim', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/events/{eventId}/claim', handler: liveEventClaimHandler,
})
