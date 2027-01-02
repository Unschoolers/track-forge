import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { testContext, testRequest } from './httpScenario.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../src/admin/adminIdentity.js'
import { paymentAdminHandler } from '../src/billing/adminRoutes.js'
import { HttpError } from '../src/http/http.js'

const { products, overdueCount, recentOrders, retryForOwner, paymentReport, cosmosContainer, retryDue } = vi.hoisted(() => ({
  products: [] as { kind: 'premium' }[],
  overdueCount: vi.fn(), recentOrders: vi.fn(), retryForOwner: vi.fn(), paymentReport: vi.fn(), cosmosContainer: vi.fn(), retryDue: vi.fn(),
}))

vi.mock('../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://admin.example', authorizeModerator: vi.fn() }))
vi.mock('../src/infrastructure/config.js', () => ({ getConfig: () => ({ databaseId: 'trackforge-prod' }) }))
vi.mock('../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn(), registerTimer: vi.fn() }))
vi.mock('../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer }))
vi.mock('../src/billing/catalog.js', () => ({ products }))
vi.mock('../src/billing/adminOrders.js', () => ({ overdueCount, recentOrders, retryForOwner, readAdminAction: vi.fn() }))
vi.mock('../src/billing/projection.js', () => ({ paymentReport, projectBilling: vi.fn(), projectConversion: vi.fn() }))
vi.mock('../src/billing/retry.js', () => ({ retryDue }))

beforeEach(() => {
  products.length = 0
  vi.clearAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'live')
})
afterEach(() => vi.unstubAllEnvs())

function summaryRequest(origin = ADMIN_ORIGIN) {
  const request = testRequest('GET', { url: 'https://example.test/api/trackforge/admin/billing',
    headers: { origin }, query: { summary: 'overdue' } })
  return paymentAdminHandler(request, testContext())
}

it('returns and coalesces only the overdue count without projecting orders or touching delivery', async () => {
  products.push({ kind: 'premium' })
  overdueCount.mockResolvedValueOnce(5)
  const results = await Promise.all([summaryRequest(), summaryRequest()])
  for (const result of results) {
    expect(result.status).toBe(200)
    expect(result.jsonBody).toEqual({ overdue: 5 })
  }
  expect(overdueCount).toHaveBeenCalledExactlyOnceWith({ databaseId: 'trackforge-prod' }, expect.any(Number))
  expect(recentOrders).not.toHaveBeenCalled()
  expect(paymentReport).not.toHaveBeenCalled()
  expect(cosmosContainer).not.toHaveBeenCalled()
  expect(retryForOwner).not.toHaveBeenCalled()
  expect(retryDue).not.toHaveBeenCalled()
})

it('returns zero for an unconfigured catalog without accessing billing storage', async () => {
  const result = await summaryRequest()
  expect(result.status).toBe(200)
  expect(result.jsonBody).toEqual({ overdue: 0 })
  expect(overdueCount).not.toHaveBeenCalled()
  expect(cosmosContainer).not.toHaveBeenCalled()
})

it('requires the owner and the approved origin before checking an overdue count', async () => {
  products.push({ kind: 'premium' })
  expect(await summaryRequest('https://other.example')).toMatchObject({ status: 403 })
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Administrator access required.'))
  expect(await summaryRequest()).toMatchObject({ status: 403 })
  expect(overdueCount).not.toHaveBeenCalled()
  expect(cosmosContainer).not.toHaveBeenCalled()
})
