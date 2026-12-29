import { projectCupAnalytics } from '../admin/cupAnalyticsReport.js'
import type { HttpRequest } from '@azure/functions'
import { projectSeason } from '../admin/seasonAnalytics.js'
import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import { response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp, registerTimer } from '../infrastructure/monitoredFunctions.js'
import { projectActivity } from './activityFeed.js'
import { projectEconomy, readEconomyDay } from './economyFeed.js'
import { projectShopStock } from './shopStockReport.js'

export async function economyDailyHandler(request: HttpRequest) {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.notFound)
  const date = request.query.get('date')
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().split('T')[0] !== date || Date.parse(date) > Date.now()) {
    return response(HTTP_STATUS.badRequest, { error: 'Provide a valid non-future UTC date (YYYY-MM-DD).' })
  }
  return response(HTTP_STATUS.ok, await readEconomyDay(cosmosContainer(getConfig(), 'analytics'), date))
}

registerHttp('trackForgeEconomyDaily', {
  route: 'trackforge/diagnostics/economy-daily', authLevel: 'function', methods: ['GET'], handler: economyDailyHandler,
})

function registerProjection(name: string, schedule: string, project: typeof projectEconomy) {
  registerTimer(name, {
    schedule,
    handler: async () => {
      if (process.env.TRACKFORGE_ENABLED !== 'true') return
      const config = getConfig()
      await project(cosmosContainer(config, 'players'), cosmosContainer(config, 'analytics'))
    },
  })
}

registerProjection('trackForgeProjectEconomyDaily', '0 5 * * * *', projectEconomy)
registerProjection('trackForgeProjectShopStock', '0 20 * * * *', projectShopStock)
registerProjection('trackForgeProjectActivityDaily', '0 10 * * * *', projectActivity)

registerTimer('trackForgeProjectSeason', {
  schedule: '0 23 * * * *',
  handler: async () => {
    const now = Date.now()
    // A nightly refresh after the season still picks up delayed verification and erasure.
    if (process.env.TRACKFORGE_ENABLED !== 'true' || now < FORGE_PASS.startsAt ||
      (now >= FORGE_PASS.endsAt && new Date(now).getUTCHours() !== 0)) return
    const config = getConfig()
    await projectSeason(cosmosContainer(config, 'players'), cosmosContainer(config, 'analytics'), now)
  },
})

registerTimer('trackForgeProjectCupAnalytics', {
  schedule: '0 50 * * * *',
  handler: async () => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return
    await projectCupAnalytics(getConfig(), Date.now())
  },
})
