import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException, backendExceptionRecord } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { RewardFailure, rewardStep, rewardFailureDetails, logRewardFailure } from './rewardFailure.js'
import { REWARD_FAILURE_HEADER, type RewardFailureStage } from '../../../../src/domain/progression/rewardFailure.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { reconcileRewardEntitlements, inspectRewardIntegrity } from './repository.js'
import { reconcilePodiumCandidates } from '../cups/cupPodium.js'
import { decodeWeeklyRewardSubmission } from '../../../../src/domain/progression/rewards.js'

type ReconciliationAttempt<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown }

async function captureReconciliation<T>(stage: RewardFailureStage, operation: () => Promise<T>): Promise<ReconciliationAttempt<T>> {
  try { return { ok: true, value: await rewardStep(stage, operation) } }
  catch (error) { return { ok: false, error } }
}

async function reconcileUserRewards(config: ReturnType<typeof getConfig>, userId: string, now: number, context: InvocationContext) {
  const podiumStarted = performance.now()
  const podium = await captureReconciliation('podium', () => reconcilePodiumCandidates(config, userId, now))
  const podiumDone = performance.now()
  const entitlements = await captureReconciliation('entitlements', () => reconcileRewardEntitlements(config, userId, now))
  const finished = performance.now()
  if (!podium.ok && !entitlements.ok) {
    const preservePodium = podium.error instanceof HttpError || !(entitlements.error instanceof HttpError)
    const secondary = preservePodium ? entitlements : podium
    if (!secondary.ok && !(secondary.error instanceof HttpError)) {
      context.error('Secondary reward reconciliation failed', backendExceptionRecord(rewardFailureDetails(secondary.error)))
    }
  }
  if (!podium.ok && podium.error instanceof HttpError) throw podium.error
  if (!entitlements.ok && entitlements.error instanceof HttpError) throw entitlements.error
  if (!podium.ok) throw podium.error
  if (!entitlements.ok) throw entitlements.error
  return {
    integrity: entitlements.value,
    podium: podium.value,
    podiumMs: podiumDone - podiumStarted,
    entitlementsMs: finished - podiumDone,
  }
}

function reconciliationBody({ integrity, podium }: Awaited<ReturnType<typeof reconcileUserRewards>>) {
  const cupFinalization = podium.finalizingWeeks.length || podium.more
    ? { weeks: podium.finalizingWeeks, more: podium.more } : undefined
  return { ...integrity, recovered: integrity.recovered + podium.recovered,
    ...(cupFinalization ? { cupFinalization } : {}) }
}

export function rewardHandler(action: 'accept' | 'reconcile') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
      if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      const config = getConfig()
      const started = performance.now()
      const userId = await gameUser(request, config.googleClientId)
      const now = Date.now()
      if (action === 'reconcile') {
        const authenticated = performance.now()
        const reconciliation = await reconcileUserRewards(config, userId, now, context)
        const finished = performance.now()
        const reply = response(HTTP_STATUS.ok, reconciliationBody(reconciliation), origin)
        const timing = [
          ['reward-auth', authenticated - started],
          ['reward-podium', reconciliation.podiumMs],
          ['reward-entitlements', reconciliation.entitlementsMs],
          ['reward-total', finished - started],
        ] as const
        return { ...reply, headers: { ...reply.headers,
          'Server-Timing': timing.map(([name, duration]) => `${name};dur=${Math.round(duration)}`).join(', '),
          ...(origin ? { 'Access-Control-Expose-Headers': 'Server-Timing' } : {}),
        } }
      }
      const submission = decodeWeeklyRewardSubmission(await readBody(request))
      if (!submission || submission.run.week === undefined || submission.completedAt > now) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid weekly reward completion.')
      // Compatibility acknowledgement drains retired participation outboxes on older APKs.
      // No reward entitlement is created.
      return response(HTTP_STATUS.ok, { accepted: true, retired: true }, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      const reply = response(HTTP_STATUS.serviceUnavailable, { error: 'Reward synchronization unavailable.' }, origin)
      logRewardFailure(context, error)
      if (error instanceof RewardFailure) {
        return { ...reply, headers: { ...reply.headers, [REWARD_FAILURE_HEADER]: error.stage,
          ...(origin ? { 'Access-Control-Expose-Headers': REWARD_FAILURE_HEADER } : {}) } }
      }
      return reply
    }
  }
}
export async function rewardAuditHandler(request: HttpRequest, context: InvocationContext) {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.notFound, { error: 'Not found.' })
  try {
    const userId = request.query.get('userId')
    if (!userId || !/^[A-Za-z0-9_-]{1,128}$/.test(userId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid player subject.')
    return response(HTTP_STATUS.ok, await inspectRewardIntegrity(getConfig(), userId))
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    logBackendException(context, 'Reward integrity audit failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Reward audit unavailable.' })
  }
}
registerHttp('trackForgeRewardAccept', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/rewards', handler: rewardHandler('accept') })
registerHttp('trackForgeRewardReconcile', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/rewards/reconcile', handler: rewardHandler('reconcile') })
registerHttp('trackForgeRewardAudit', { methods: ['GET'], authLevel: 'function', route: 'trackforge/diagnostics/rewards', handler: rewardAuditHandler })
