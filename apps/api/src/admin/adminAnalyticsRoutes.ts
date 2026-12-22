import { analyticsReport } from './analyticsReport.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { getConfig } from '../infrastructure/config.js'
import { response } from '../http/http.js'
import { activePlayerActivity } from '../auth/playerPresence.js'
import { countAccountProviders, readPlayerAccountTypes, type AccountProvider } from './playerAccountMix.js'
import { playerLaunch } from './playerLaunch.js'

const DAY = 86_400_000

/** Approximate engagement from existing daily presence and modification timestamps. */
export async function adminActivity(config: ReturnType<typeof getConfig>, now: number, accounts?: { onUnavailable: () => void }) {
  const activity = await activePlayerActivity(config, now)
  let types: ReadonlyMap<string, AccountProvider> | undefined
  if (accounts) {
    try {
      types = await readPlayerAccountTypes(config, activity.filter(player => player.lastActivityAt >= now - 90 * DAY).map(player => player.userId))
    } catch {
      accounts.onUnavailable()
    }
  }
  function counts(days: number) {
    const cutoff = now - days * DAY
    let count = 0
    let newPlayers = 0
    const owners: string[] = []
    for (const player of activity) {
      if (player.lastActivityAt < cutoff) continue
      count++
      if (accounts && types) owners.push(player.userId)
      if (player.firstSyncedAt !== undefined && player.firstSyncedAt >= cutoff) newPlayers++
    }
    return { count, newPlayers, ...(accounts ? { providers: types ? countAccountProviders(owners, types) : null } : {}) }
  }
  const windows = [7, 30, 90].map(days => ({ days, ...counts(days) }))
  return { windows, lastDay: counts(1), ...(accounts ? { launch: playerLaunch(activity, now) } : {}),
    caveat: 'Activity is estimated from daily connections, progress updates and device sessions. Offline play is excluded.' }
}

export const adminAnalyticsHandler = createAdminRouteHandler({
  methods: ['GET'],
  errorMessage: 'Admin analytics unavailable.',
  handle: async (request, context, origin) => {
    if (request.query?.has('report')) {
      const data = await analyticsReport(cosmosContainer(getConfig(), 'analytics'), request.query, Date.now())
      return response(HTTP_STATUS.ok, data, origin)
    }
    const accounts = request.query?.get('accounts') === '1'
      ? { onUnavailable: () => context.warn('Admin account mix unavailable. Active player totals remain available.') }
      : undefined
    return response(HTTP_STATUS.ok, await adminActivity(getConfig(), Date.now(), accounts), origin)
  },
})

registerHttp('trackForgeAdminAnalytics', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/analytics', handler: adminAnalyticsHandler })
