import { requireAccountNotDeleting } from './accountDeletionStore.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { verifyGoogleUser } from './auth.js'
import { requireCurrentClient } from './clientVersion.js'
import { getConfig } from './config.js'
import { issueSession, rotateSession, revokeSession, sessionStore, type SessionStore } from './deviceSessions.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'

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
  const result = await measure('refresh-total', () => rotateSession(timedStore, body, Date.now(),
    userId => measure('deletion-check', () => requireAccountNotDeleting(config, userId))))
  const reply = response(200, result, origin)
  return { ...reply, headers: { ...reply.headers,
    'Server-Timing': [...durations].map(([metric, duration]) => metric + ';dur=' + Math.round(duration)).join(', '),
    ...(origin ? { 'Access-Control-Expose-Headers': 'Server-Timing' } : {}),
  } }
}

export function deviceSessionHandler(action: 'exchange' | 'refresh' | 'logout') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(503, 'Cloud service temporarily unavailable.')
      if (process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true') return response(404, { code: 'sessions_unsupported' }, origin)
      const config = getConfig()
      const store = sessionStore(config)
      if (action === 'exchange') {
        // Desktop Google tokens are accepted only for exchange into a Track Forge device session.
        const desktopClientId = process.env.TRACKFORGE_GOOGLE_DESKTOP_CLIENT_ID?.trim()
        const audiences = desktopClientId ? [config.googleClientId, desktopClientId] : [config.googleClientId]
        const userId = await verifyGoogleUser(request, audiences)
        requireCurrentClient(request)
        const body = await readBody(request)
        if (body.expectedUserId !== undefined && body.expectedUserId !== userId) throw new HttpError(403, 'Cloud account changed.')
        await requireAccountNotDeleting(config, userId)
        return response(200, await issueSession(store, userId), origin)
      }
      const body = await readBody(request)
      if (action === 'refresh') return await refreshSession(store, body, config, origin)
      await revokeSession(store, body.refreshToken)
      return response(204, undefined, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Device session operation failed', action, error instanceof Error ? error.name : 'Unknown error')
      return response(503, { error: 'Device session temporarily unavailable.' }, origin)
    }
  }
}
for (const action of ['exchange', 'refresh', 'logout'] as const) {
  app.http(`trackForgeDeviceSession${action}`, {
    methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/auth/${action}`, handler: deviceSessionHandler(action),
  })
}
