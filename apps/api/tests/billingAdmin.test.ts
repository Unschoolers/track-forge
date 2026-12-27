import { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ADMIN_ORIGIN, authorizeModerator } from '../src/admin/adminIdentity.js'
import { adminOrder, readAdminAction, retryForOwner } from '../src/billing/adminOrders.js'
import { paymentAdminHandler, paymentWindow } from '../src/billing/adminRoutes.js'
import { billingMode } from '../src/billing/environment.js'
import { newOrder, readOrder } from '../src/billing/orders.js'
import { retryOrder } from '../src/billing/retry.js'
import { writePlayerOwnerBatch } from '../src/infrastructure/playerOwnerBatch.js'
import { HttpError } from '../src/http/http.js'

vi.mock('../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://admin.example', authorizeModerator: vi.fn() }))
vi.mock('../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn(), registerTimer: vi.fn() }))
vi.mock('../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../src/billing/retry.js', () => ({ retryOrder: vi.fn(), retryDue: vi.fn() }))
vi.mock('../src/billing/orders.js', async original => ({
  ...await original<typeof import('../src/billing/orders.js')>(), readOrder: vi.fn(),
}))

const config = { databaseId: 'trackforge-prod', cosmosEndpoint: 'https://example.test/', googleClientId: 'test' }
const order = { ...newOrder('123', 'play', 'secret-token', 0), status: 'retryable' as const,
  _etag: 'version', purchasedAt: 1, sealedToken: 'encrypted-data', providerOrderId: 'private', attempts: 2 }
const { reference, userId } = order
const retry = () => retryForOwner(config, userId, reference, 'owner-subject')
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readOrder).mockResolvedValue(order)
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(true)
})
afterEach(() => vi.unstubAllEnvs())

it('rejects sandbox mode against live inventory and live keys against the sandbox', () => {
  const sandbox = { ...config, databaseId: 'trackforge-billing-test' }
  expect(billingMode(config)).toBe('live')
  expect(billingMode(sandbox)).toBeUndefined()
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'test')
  expect(billingMode(config)).toBeUndefined()
  expect(billingMode(sandbox)).toBe('test')
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'typo')
  expect(billingMode(config)).toBeUndefined()
})

it('requires owner authorization before any action even from the admin website', async () => {
  vi.mocked(authorizeModerator).mockRejectedValue(new HttpError(403, 'Forbidden'))
  const request = new HttpRequest({ method: 'POST', url: 'https://example.test/admin/billing',
    headers: { origin: ADMIN_ORIGIN }, body: { string: JSON.stringify({ action: 'retry', userId, reference }) } })
  expect(await paymentAdminHandler(request, new InvocationContext())).toMatchObject({ status: 403 })
  expect(readOrder).not.toHaveBeenCalled()
  expect(retryOrder).not.toHaveBeenCalled()
})

it('rejects unsolicited grant fields, unsafe references and invalid report windows', () => {
  expect(readAdminAction({ action: 'history', userId })).toEqual({ action: 'history', userId })
  expect(() => readAdminAction({ action: 'retry', userId, reference, coins: 500 })).toThrow(HttpError)
  expect(() => readAdminAction({ action: 'retry', userId, reference: 'secret-token' })).toThrow(HttpError)
  expect(() => paymentWindow(new URLSearchParams('days=30&end=2025-02-31'))).toThrow(HttpError)
  expect(() => paymentWindow(new URLSearchParams('days=365&end=2025-01-01'))).toThrow(HttpError)
  expect(paymentWindow(new URLSearchParams('days=7&end=2025-01-01')).days).toBe(7)
})

it('exposes only a support reference and flags paid but undelivered orders', () => {
  const summary = adminOrder(order, 1_000_000)
  expect(summary).toMatchObject({ reference, overdue: true, credited: false })
  expect(JSON.stringify(summary)).not.toMatch(/secret-token|encrypted-data|private|version/)
  expect(adminOrder({ ...order, creditedAt: 200 }, 1_000_000).overdue).toBe(false)
})

it.each(['delivered', 'pending', 'review', 'cancelled'] as const)('blocks redelivery of %s orders', async status => {
  vi.mocked(readOrder).mockResolvedValue({ ...order, status })
  await expect(retry()).rejects.toThrow(HttpError)
  expect(retryOrder).not.toHaveBeenCalled()
})

it('blocks an operator retry if the order changed or audit could not commit', async () => {
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(false)
  await expect(retry()).rejects.toThrow(HttpError)
  expect(retryOrder).not.toHaveBeenCalled()
})

it('records the operator action before delivery and records an indeterminate outcome on failure', async () => {
  vi.mocked(retryOrder).mockRejectedValue(new Error('provider timeout'))
  await expect(retry()).rejects.toThrow('provider timeout')
  expect(writePlayerOwnerBatch).toHaveBeenCalledBefore(retryOrder)
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(2)
  const evidence = JSON.stringify(vi.mocked(writePlayerOwnerBatch).mock.calls)
  expect(evidence).toContain('unconfirmed')
  expect(evidence).not.toMatch(/owner-subject|secret-token|encrypted-data/)
})
