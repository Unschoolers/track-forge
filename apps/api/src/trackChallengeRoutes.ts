import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { COMMUNITY_POLICY_VERSION, COMMUNITY_REPORT_REASONS } from '../../../src/domain/community/publicContentPolicy.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { MAX_TRACK_BYTES } from './trackBackup.js'
import { blockChallengeSender, downloadTrackChallenge, reportChallengeSender, sendTrackChallenge, trackChallengesEnabled } from './trackChallengeStore.js'

export async function trackChallengeHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true' || !trackChallengesEnabled())
      return response(503, { error: 'Track challenges unavailable.' }, origin)
    const config = getConfig()
    const owner = await gameUser(request, config.googleClientId)
    const now = Date.now()
    const id = request.params.messageId
    if (request.method === 'GET' && id)
      return response(200, { content: await downloadTrackChallenge(config, owner, id, now) }, origin)
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const body = await readBody(request, id ? 1024 : MAX_TRACK_BYTES + 4096)
    if (!id) {
      if (Object.keys(body).length !== 3 || typeof body.recipient !== 'string' || body.recipient.length > 100 ||
          typeof body.content !== 'string' || !body.content || body.policyVersion !== COMMUNITY_POLICY_VERSION)
        throw new HttpError(400, 'Invalid track challenge or community policy.')
      await sendTrackChallenge(config, owner, body.recipient, body.content, now)
    } else if (body.action === 'block' && Object.keys(body).length === 1) {
      await blockChallengeSender(config, owner, id, now)
    } else if (body.action === 'report' && Object.keys(body).length === 2) {
      const reason = COMMUNITY_REPORT_REASONS.find(([code]) => code === body.reason)?.[0]
      if (!reason) throw new HttpError(400, 'Invalid report reason.')
      await reportChallengeSender(config, owner, id, reason, now)
    } else throw new HttpError(400, 'Invalid challenge action.')
    return response(200, { accepted: true }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Track challenge failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Track challenge unavailable.' }, origin)
  }
}

app.http('trackForgeSendChallenge', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/inbox/challenges', handler: trackChallengeHandler })
app.http('trackForgeOpenChallenge', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/inbox/challenges/{messageId}', handler: trackChallengeHandler })
