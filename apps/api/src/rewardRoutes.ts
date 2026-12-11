import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { reconcileRewardEntitlements, inspectRewardIntegrity } from './repository.js'
import { reconcilePodiumCandidates } from './cupPodium.js'
import { decodeWeeklyRewardSubmission } from '../../../src/domain/progression/rewards.js'

export function rewardHandler(action: 'accept' | 'reconcile') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(503, { error: 'Cloud service temporarily unavailable.' }, origin)
      if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
      const config = getConfig()
      const started = performance.now()
      const userId = await gameUser(request, config.googleClientId)
      const now = Date.now()
      if (action === 'reconcile') {
        const authenticated = performance.now()
        const recovered = await reconcilePodiumCandidates(config, userId, now)
        const podiumDone = performance.now()
        const integrity = await reconcileRewardEntitlements(config, userId, now)
        const finished = performance.now()
        const reply = response(200, { ...integrity, recovered: integrity.recovered + recovered }, origin)
        const timing = [
          ['reward-auth', authenticated - started],
          ['reward-podium', podiumDone - authenticated],
          ['reward-entitlements', finished - podiumDone],
          ['reward-total', finished - started],
        ] as const
        return { ...reply, headers: { ...reply.headers,
          'Server-Timing': timing.map(([name, duration]) => name + ';dur=' + Math.round(duration)).join(', '),
          ...(origin ? { 'Access-Control-Expose-Headers': 'Server-Timing' } : {}),
        } }
      }
      const submission = decodeWeeklyRewardSubmission(await readBody(request))
      if (!submission || submission.run.week === undefined || submission.completedAt > now) throw new HttpError(400, 'Invalid weekly reward completion.')
      // Compatibility acknowledgement drains retired participation outboxes on older APKs.
      // No reward entitlement is created.
      return response(200, { accepted: true, retired: true }, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Reward synchronization failed', error instanceof Error ? error.name : 'Unknown error')
      return response(503, { error: 'Reward synchronization unavailable.' }, origin)
    }
  }
}
export async function rewardAuditHandler(request: HttpRequest, context: InvocationContext) {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return response(404, { error: 'Not found.' })
  try {
    const userId = request.query.get('userId')
    if (!userId || !/^[A-Za-z0-9_-]{1,128}$/.test(userId)) throw new HttpError(400, 'Invalid player subject.')
    return response(200, await inspectRewardIntegrity(getConfig(), userId))
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    context.error('Reward integrity audit failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Reward audit unavailable.' })
  }
}
app.http('trackForgeRewardAccept', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/rewards', handler: rewardHandler('accept') })
app.http('trackForgeRewardReconcile', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/rewards/reconcile', handler: rewardHandler('reconcile') })
app.http('trackForgeRewardAudit', { methods: ['GET'], authLevel: 'function', route: 'trackforge/diagnostics/rewards', handler: rewardAuditHandler })
