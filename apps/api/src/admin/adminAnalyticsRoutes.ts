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
  function counts(days: number) {
    const cutoff = now - days * DAY
    let count = 0
    let newPlayers = 0
    for (const player of activity) {
      if (player.lastActivityAt < cutoff) continue
      count++
      if (player.firstSyncedAt !== undefined && player.firstSyncedAt >= cutoff) newPlayers++
    }
    return { count, newPlayers }
  }
  const windows = [7, 30, 90].map(days => ({ days, ...counts(days) }))
  return { windows, lastDay: counts(1),
    caveat: 'Activity is estimated from daily connections, progress updates and device sessions. Offline play is excluded.' }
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
