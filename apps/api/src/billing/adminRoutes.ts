import { configuredAdminOwner } from '../admin/adminIdentity.js'
import { createAdminRouteHandler } from '../admin/adminRoute.js'
import { HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp, registerTimer } from '../infrastructure/monitoredFunctions.js'
import { overdueCount, readAdminAction, recentOrders, retryForOwner } from './adminOrders.js'
import { products } from './catalog.js'
import { billingMode } from './environment.js'
import { paymentReport, projectBilling, projectConversion } from './projection.js'
import { retryDue } from './retry.js'

const WEEK = 7
const MONTH = 30
const WINDOWS = [1, WEEK, MONTH]
const ACTION_SIZE = 512
export function paymentWindow(query: URLSearchParams) {
  const date = query.get('end') ?? ''
  const days = Number(query.get('days'))
  const end = Date.parse(date)
  if (!WINDOWS.includes(days) || !Number.isFinite(end) || end > Date.now() || new Date(end).toISOString().split('T')[0] !== date)
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose a valid UTC reporting period.')
  return { end, days }
}

const SUMMARY_MS = 60_000
let billingSummary: { expires: number; count: Promise<number> } | undefined

// Serve a count only. Coalesce dashboard opens in this worker without caching any order data.
function overdueSummary(config: ReturnType<typeof getConfig>) {
  const now = Date.now()
  if (!billingSummary || billingSummary.expires <= now) {
    const count = overdueCount(config, now)
    billingSummary = { expires: now + SUMMARY_MS, count }
    void count.catch(() => { if (billingSummary?.count === count) billingSummary = undefined })
  }
  return billingSummary.count
}

export const paymentAdminHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Payment operations unavailable.',
  handle: async (request, _context, origin) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.notFound, undefined, origin)
    const config = getConfig()
    const summary = request.method === 'GET' && request.query.get('summary') === 'overdue'
    if (summary && !products.length) return response(HTTP_STATUS.ok, { overdue: 0 }, origin)
    const mode = billingMode(config)
    if (!mode) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Payment environment unavailable.')
    if (summary) return response(HTTP_STATUS.ok, { overdue: await overdueSummary(config) }, origin)
    if (request.method === 'POST') {
      const action = readAdminAction(await readBody(request, ACTION_SIZE))
      if (action.action === 'lookup') return response(HTTP_STATUS.ok, await recentOrders(config, undefined, action.suffix), origin)
      const result = action.action === 'history' ? await recentOrders(config, action.userId)
        : await retryForOwner(config, action.userId, action.reference, configuredAdminOwner().subject)
      return response(HTTP_STATUS.ok, result, origin)
    }
    const { end, days } = paymentWindow(request.query)
    const [report, queue] = await Promise.all([
      paymentReport(cosmosContainer(config, 'analytics'), end, days), recentOrders(config),
    ])
    return response(HTTP_STATUS.ok, { ...report, ...queue, mode, enabled: products.length > 0 }, origin)
  },
})
registerHttp('trackForgeAdminBilling', {
  route: 'trackforge/admin/billing', methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', handler: paymentAdminHandler,
})

function activeConfig() {
  if (process.env.TRACKFORGE_ENABLED !== 'true' || !products.length) return
  const config = getConfig()
  if (billingMode(config)) return config
}

registerTimer('trackForgeBillingRetry', {
  schedule: '0 */2 * * * *',
  handler: async (_timer, context) => {
    const config = activeConfig()
    if (!config) return
    const result = await retryDue(config)
    if (result.failed) context.warn('Billing retries failed', { count: result.failed })
  },
})

// Preserve the existing alert function's identity and cadence for monitoring.
registerTimer('trackForgeBillingReport', {
  schedule: '0 */5 * * * *',
  handler: async (_timer, context) => {
    const config = activeConfig()
    if (!config) return
    const count = await overdueCount(config, Date.now())
    if (count) context.warn('Billing delivery overdue', { count })
  },
})

registerTimer('trackForgeProjectBillingDaily', {
  schedule: '0 40 * * * *',
  handler: async () => {
    const config = activeConfig()
    if (!config) return
    await projectBilling(cosmosContainer(config, 'players'), cosmosContainer(config, 'analytics'))
  },
})

registerTimer('trackForgePremiumConversion', {
  schedule: '0 32 * * * *',
  handler: async () => {
    const config = activeConfig()
    if (config && products.some(product => product.kind === 'premium'))
      await projectConversion(cosmosContainer(config, 'players'), cosmosContainer(config, 'analytics'), Date.now())
  },
})
