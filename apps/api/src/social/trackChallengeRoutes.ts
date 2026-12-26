import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { COMMUNITY_POLICY_VERSION, COMMUNITY_REPORT_REASONS } from '../../../../src/domain/community/publicContentPolicy.js'
import { isRaceReaction } from '../../../../src/domain/progression/trackChallenge.js'
import { registeredGameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { MAX_TRACK_BYTES } from '../tracks/trackBackup.js'
import { blockChallengeSender, downloadTrackChallenge, reportChallengeSender, replyTrackChallenge, sendTrackChallenge } from './trackChallengeStore.js'
import { socialNotificationPublisher } from '../notifications/notificationEvents.js'

function decodeReply(body: Awaited<ReturnType<typeof readBody>>, id: string) {
  if (Object.keys(body).some(key => !['action', 'content', 'policyVersion', 'reaction', 'operationId'].includes(key)) ||
      typeof body.content !== 'string' || !body.content || body.policyVersion !== COMMUNITY_POLICY_VERSION ||
      (body.reaction !== undefined && !isRaceReaction(body.reaction)) ||
      (body.operationId !== undefined && (typeof body.operationId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.operationId))))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid challenge reply.')
  return { type: 'reply' as const, id, content: body.content, reaction: isRaceReaction(body.reaction) ? body.reaction : undefined,
    ...(typeof body.operationId === 'string' ? { operationId: body.operationId.toLowerCase() } : {}) }
}

/** Validate the complete command before any write; each accepted action has one payload shape. */
function decodeChallengeCommand(body: Awaited<ReturnType<typeof readBody>>, id: string | undefined) {
  const keys = Object.keys(body).length
  if (!id) {
    if (keys !== 3 || typeof body.recipient !== 'string' || body.recipient.length > 100 ||
        typeof body.content !== 'string' || !body.content || body.policyVersion !== COMMUNITY_POLICY_VERSION)
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track challenge or community policy.')
    return { type: 'send' as const, recipient: body.recipient, content: body.content }
  }
  if (body.action === 'reply') return decodeReply(body, id)
  if (body.action === 'block' && keys === 1) return { type: 'block' as const, id }
  if (body.action === 'report' && keys === 2) {
    const reason = COMMUNITY_REPORT_REASONS.find(([code]) => code === body.reason)?.[0]
    if (!reason) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid report reason.')
    return { type: 'report' as const, id, reason }
  }
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid challenge action.')
}

export async function trackChallengeHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Track challenges unavailable.' }, origin)
    const config = getConfig()
    const owner = await registeredGameUser(request, config.googleClientId)
    const now = Date.now()
    const id = request.params.messageId
    if (request.method === 'GET' && id)
      return response(HTTP_STATUS.ok, { content: await downloadTrackChallenge(config, owner, id, now) }, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const body = await readBody(request, MAX_TRACK_BYTES + 4096)
    const command = decodeChallengeCommand(body, id)
    switch (command.type) {
      case 'send':
        await sendTrackChallenge(config, owner, command, now, socialNotificationPublisher(config, context))
        break
      case 'reply':
        await replyTrackChallenge(config, owner, command, now, socialNotificationPublisher(config, context))
        break
      case 'block':
        await blockChallengeSender(config, owner, command.id, now)
        break
      case 'report':
        await reportChallengeSender(config, owner, command.id, command.reason, now)
        break
    }
    return response(HTTP_STATUS.ok, { accepted: true }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Track challenge failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Track challenge unavailable.' }, origin)
  }
}

registerHttp('trackForgeSendChallenge', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/inbox/challenges', handler: trackChallengeHandler })
registerHttp('trackForgeOpenChallenge', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/inbox/challenges/{messageId}', handler: trackChallengeHandler })

