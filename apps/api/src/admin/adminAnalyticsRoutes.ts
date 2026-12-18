import { analyticsReport } from './analyticsReport.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { getConfig } from '../infrastructure/config.js'
import { response } from '../http/http.js'
import { activePlayerActivity } from '../auth/playerPresence.js'

const DAY = 86_400_000

/** Approximate engagement from existing daily presence and modification timestamps. */
export async function adminActivity(config: ReturnType<typeof getConfig>, now: number) {
  const activity = await activePlayerActivity(config, now)
  const counts = [7, 30, 90].map(days => ({ days, count: activity.filter(row => row.lastActivityAt >= now - days * DAY).length }))
  return { windows: counts, caveat: 'Approximate activity: daily presence is recorded at most once per UTC day; historical progress and device-session timestamps are proxies, not a complete login or race-event history.' }
}

export const adminAnalyticsHandler = createAdminRouteHandler({
  methods: ['GET'],
  errorMessage: 'Admin analytics unavailable.',
  handle: async (request, _context, origin) => {
    if (request.query?.has('report')) {
      const data = await analyticsReport(cosmosContainer(getConfig(), 'analytics'), request.query, Date.now())
      return response(HTTP_STATUS.ok, data, origin)
    }
    return response(HTTP_STATUS.ok, await adminActivity(getConfig(), Date.now()), origin)
  },
})

registerHttp('trackForgeAdminAnalytics', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/analytics', handler: adminAnalyticsHandler })
