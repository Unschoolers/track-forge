import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { HttpError, response } from './http.js'
import { activePlayerActivity } from './playerPresence.js'

const DAY = 86_400_000

/** Approximate engagement from existing daily presence and modification timestamps. */
export async function adminActivity(config: ReturnType<typeof getConfig>, now: number) {
  const activity = await activePlayerActivity(config, now)
  const counts = [7, 30, 90].map(days => ({ days, count: activity.filter(row => row.lastActivityAt >= now - days * DAY).length }))
  return { windows: counts, caveat: 'Approximate activity: daily presence is recorded at most once per UTC day; historical progress and device-session timestamps are proxies, not a complete login or race-event history.' }
}

export async function adminAnalyticsHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    return response(200, await adminActivity(getConfig(), Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Admin analytics unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Admin analytics unavailable.' }, origin)
  }
}

app.http('trackForgeAdminAnalytics', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/analytics', handler: adminAnalyticsHandler })
