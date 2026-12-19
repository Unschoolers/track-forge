import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { logOperationFailure } from '../infrastructure/operationFailureTelemetry.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { verifyGoogleIdentity } from './googleIdentity.js'
import { googleAccountCreationAdmission } from './accountCreationPolicy.js'
import { resolveRegisteredIdentity } from './registeredIdentity.js'
import { admitLegacyGoogleSession } from './guestLink.js'
import { authenticateGuestIdentity, type AccountKind } from './identityStore.js'
import { requireCurrentClient } from './clientVersion.js'
import { getConfig } from '../infrastructure/config.js'
import { issueSession, rotateSession, revokeSession, sessionStore, type SessionStore } from './deviceSessions.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'

type RefreshMetric = 'session-read' | 'deletion-check' | 'session-replace' | 'refresh-total'

async function refreshSession(store: SessionStore, body: Record<string, unknown>, config: ReturnType<typeof getConfig>, origin: string | undefined) {
  const durations = new Map<RefreshMetric, number>()
  async function measure<T>(metric: RefreshMetric, operation: () => Promise<T>): Promise<T> {
    const start = performance.now()
    try { return await operation() }
    finally { durations.set(metric, (durations.get(metric) ?? 0) + performance.now() - start) }
  }
  const timedStore: SessionStore = {
    ...store,
    read: id => measure('session-read', () => store.read(id)),
    replace: (row, etag) => measure('session-replace', () => store.replace(row, etag)),
  }
  let accountKind: AccountKind = 'registered'
  const result = await measure('refresh-total', () => rotateSession(timedStore, body, Date.now(),
    (userId, issuedKind) => measure('deletion-check', async () => {
      if (/^[0-9]{1,128}$/.test(userId)) await admitLegacyGoogleSession(config, userId)
      accountKind = /^[0-9]{1,128}$/.test(userId) ? 'registered' : await authenticateGuestIdentity(config, userId)
      if (accountKind !== issuedKind) throw new HttpError(HTTP_STATUS.unauthorized, 'Device session expired or revoked.')
      await requireAccountNotDeleting(config, userId)
    })))
  const reply = response(HTTP_STATUS.ok, { ...result, accountKind }, origin)
  return { ...reply, headers: { ...reply.headers,
    'Server-Timing': [...durations].map(([metric, duration]) => `${metric};dur=${Math.round(duration)}`).join(', '),
    ...(origin ? { 'Access-Control-Expose-Headers': 'Server-Timing' } : {}),
  } }
}

export function deviceSessionHandler(action: 'exchange' | 'refresh' | 'logout') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
      if (process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true') return response(HTTP_STATUS.notFound, { code: 'sessions_unsupported' }, origin)
      const config = getConfig()
      const store = sessionStore(config)
      if (action === 'exchange') {
        // Desktop Google tokens are accepted only for exchange into a Track Forge device session.
        const desktopClientId = process.env.TRACKFORGE_GOOGLE_DESKTOP_CLIENT_ID?.trim()
        const audiences = desktopClientId ? [config.googleClientId, desktopClientId] : [config.googleClientId]
        const identity = await verifyGoogleIdentity(request, audiences)
        requireCurrentClient(request)
        const userId = await resolveRegisteredIdentity(config, identity, googleAccountCreationAdmission(config, request))
        const body = await readBody(request)
        if (body.expectedUserId !== undefined && body.expectedUserId !== userId) throw new HttpError(HTTP_STATUS.forbidden, 'Cloud account changed.')
        await requireAccountNotDeleting(config, userId)
        return response(HTTP_STATUS.ok, { ...await issueSession(store, userId, Date.now(), 'registered'), accountKind: 'registered' }, origin)
      }
      const body = await readBody(request)
      if (action === 'refresh') return await refreshSession(store, body, config, origin)
      await revokeSession(store, body.refreshToken)
      return response(HTTP_STATUS.noContent, undefined, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Device session operation failed', error, action)
      logOperationFailure(context, 'request', error)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Device session temporarily unavailable.' }, origin)
    }
  }
}
for (const action of ['exchange', 'refresh', 'logout'] as const) {
  registerHttp(`trackForgeDeviceSession${action}`, {
    methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/auth/${action}`, handler: deviceSessionHandler(action),
  })
}
