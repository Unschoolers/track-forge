import { socialNotificationPublisher, type SocialNotificationPublisher } from '../notifications/notificationEvents.js'
import { profileReadFailure } from '../infrastructure/httpFailureTelemetry.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { friendAction, relationshipId } from '../../../../src/domain/progression/friends.js'
import { registeredGameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { actOnFriend, creatorFriend, findFriendName, listFriends, requestFriend } from './friendService.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'

export async function friendsHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Friends unavailable.' }, origin)
    const config = getConfig()
    const owner = await registeredGameUser(request, config.googleClientId)
    const now = Date.now()
    if (request.method === 'GET') {
      const items = await listFriends(config, owner, now, profileReadFailure(context, 'Friend profile details unavailable.'))
      return response(HTTP_STATUS.ok, { items }, origin)
    }
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const body = await readBody(request, 1024)
    const result = await dispatchFriendAction(config, owner, body, now, socialNotificationPublisher(config, context))
    return response(HTTP_STATUS.ok, result, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Friends unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Friends unavailable.' }, origin)
  }
}
async function dispatchFriendAction(config: ReturnType<typeof getConfig>, owner: string, body: Record<string, unknown>, now: number,
  notify: SocialNotificationPublisher) {
  if (Object.keys(body).length !== 2) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid friend action.')
  if (body.action === 'creator-status' || body.action === 'creator-request')
    return { friend: await creatorFriend(config, owner, body.trackId, now, { request: body.action === 'creator-request', notify }) }
  if (body.action === 'find') return { name: await findFriendName(config, owner, body.name) }
  if (body.action === 'request') await requestFriend(config, owner, body.name, now, notify)
  else if (friendAction(body.action) && relationshipId(body.id)) await actOnFriend(config, owner, body.id, body.action, now)
  else throw new HttpError(HTTP_STATUS.badRequest, 'Invalid friend action.')
  return { accepted: true }
}
registerHttp('trackForgeFriends', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/friends', handler: friendsHandler })

