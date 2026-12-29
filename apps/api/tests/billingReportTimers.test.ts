import { InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registerTimer } from '../src/infrastructure/monitoredFunctions.js'
import { overdueCount } from '../src/billing/adminOrders.js'
import { projectBilling, projectConversion } from '../src/billing/projection.js'
import { retryDue } from '../src/billing/retry.js'
import '../src/billing/adminRoutes.js'

vi.mock('../src/admin/adminIdentity.js', () => ({ configuredAdminOwner: vi.fn() }))
vi.mock('../src/admin/adminRoute.js', () => ({ createAdminRouteHandler: vi.fn() }))
vi.mock('../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn(), registerTimer: vi.fn() }))
vi.mock('../src/infrastructure/config.js', () => ({ getConfig: () => ({ databaseId: 'trackforge-prod' }) }))
vi.mock('../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: (_config: unknown, name: string) => name }))
vi.mock('../src/billing/catalog.js', () => ({ products: [{ kind: 'premium' }] }))
vi.mock('../src/billing/adminOrders.js', () => ({
  overdueCount: vi.fn(), readAdminAction: vi.fn(), recentOrders: vi.fn(), retryForOwner: vi.fn(),
}))
vi.mock('../src/billing/projection.js', () => ({ paymentReport: vi.fn(), projectBilling: vi.fn(), projectConversion: vi.fn() }))
vi.mock('../src/billing/retry.js', () => ({ retryDue: vi.fn() }))

const timers = new Map(vi.mocked(registerTimer).mock.calls)

async function run(name: string, context = new InvocationContext()) {
  const timer = timers.get(name)
  if (!timer) throw new Error(`Missing timer: ${name}`)
  await timer.handler({ isPastDue: false }, context)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'live')
  vi.mocked(overdueCount).mockResolvedValue(2)
  vi.mocked(retryDue).mockResolvedValue({ processed: 0, failed: 0 })
})
afterEach(() => vi.unstubAllEnvs())

it('runs the analytics projection hourly but retains payment alert and retry schedules', () => {
  expect(Array.from(timers, ([name, options]) => [name, options.schedule])).toEqual([
    ['trackForgeBillingRetry', '0 */2 * * * *'],
    ['trackForgeBillingReport', '0 */5 * * * *'],
    ['trackForgeProjectBillingDaily', '0 40 * * * *'],
    ['trackForgePremiumConversion', '0 32 * * * *'],
  ])
})

it('checks overdue delivery without re-reading the analytics feed', async () => {
  const context = new InvocationContext()
  const warn = vi.spyOn(context, 'warn')
  await run('trackForgeBillingReport', context)
  expect(overdueCount).toHaveBeenCalledOnce()
  expect(warn).toHaveBeenCalledWith('Billing delivery overdue', { count: 2 })
  expect(projectBilling).not.toHaveBeenCalled()
  expect(retryDue).not.toHaveBeenCalled()
})

it('keeps hourly reporting independent of payment delivery and overdue checks', async () => {
  await run('trackForgeProjectBillingDaily')
  expect(projectBilling).toHaveBeenCalledOnce()
  expect(projectBilling).toHaveBeenCalledWith('players', 'analytics')
  expect(overdueCount).not.toHaveBeenCalled()
  expect(retryDue).not.toHaveBeenCalled()
  expect(projectConversion).not.toHaveBeenCalled()
})

it.each([{ enabled: 'false', mode: 'live' }, { enabled: 'true', mode: 'test' }])(
  'does not run reporting or delivery monitoring under an inactive billing configuration %o', async ({ enabled, mode }) => {
    vi.stubEnv('TRACKFORGE_ENABLED', enabled)
    vi.stubEnv('TRACKFORGE_BILLING_MODE', mode)
    await run('trackForgeBillingReport')
    await run('trackForgeProjectBillingDaily')
    expect(overdueCount).not.toHaveBeenCalled()
    expect(projectBilling).not.toHaveBeenCalled()
  },
)
