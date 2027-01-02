import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { adminPlayerSupportHandler } from '../../src/admin/adminPlayerSupportRoutes.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { supportBinding } from '../../src/admin/adminSupportRecipient.js'
import { resolveChallengeRecipient } from '../../src/auth/playerNames.js'
import { recentOrders } from '../../src/billing/adminOrders.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { listRewardProvenance } from '../../src/progression/rewardProvenanceQuery.js'
import { readProgress } from '../../src/progression/repository.js'
import { createProgress } from '../../src/progression/progress.js'
import { createRewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { HttpError } from '../../src/http/http.js'
import { testContext, testRequest } from '../httpScenario.js'

const config = { cosmosEndpoint: 'https://test.invalid/', databaseId: 'test', googleClientId: 'test' }
vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/admin/adminIdentity.js')>(), authorizeModerator: vi.fn(),
}))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => config }))
vi.mock('../../src/auth/playerNames.js', () => ({ resolveChallengeRecipient: vi.fn() }))
vi.mock('../../src/billing/adminOrders.js', () => ({ recentOrders: vi.fn() }))
vi.mock('../../src/billing/environment.js', () => ({ billingMode: () => 'test' }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('../../src/progression/rewardProvenanceQuery.js', () => ({ listRewardProvenance: vi.fn() }))
vi.mock('../../src/admin/races/raceRecordSources.js', () => ({ recordedBuilds: vi.fn() }))

const owner = '123456789012345678901'
const body = { mode: 'name', value: 'Driver', binding: supportBinding(owner) }
const context = testContext()
const call = (data: unknown, origin = ADMIN_ORIGIN) => adminPlayerSupportHandler(testRequest('POST', { headers: { origin }, json: data }), context)

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(resolveChallengeRecipient).mockResolvedValue(owner)
  vi.mocked(readProgress).mockResolvedValue(createProgress(owner, 1234))
})
afterEach(() => vi.unstubAllEnvs())

it('denies unauthorized sessions, reused names, and write actions before reading private history', async () => {
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Denied'))
  expect(await call({ ...body, action: 'orders' })).toMatchObject({ status: 403 })
  expect(await call({ ...body, action: 'orders' }, 'https://unauthorized.invalid')).toMatchObject({ status: 403 })
  vi.mocked(resolveChallengeRecipient).mockResolvedValueOnce('98765')
  expect(await call({ ...body, action: 'orders' })).toMatchObject({ status: 409 })
  expect(await call({ ...body, action: 'retry' })).toMatchObject({ status: 400 })
  expect(requireAccountNotDeleting).not.toHaveBeenCalled()
  expect(recentOrders).not.toHaveBeenCalled()
  expect(listRewardProvenance).not.toHaveBeenCalled()
})

it('returns order history from the selected account without its ID or retry authority', async () => {
  const order = { userId: owner, reference: `order:play:${'b'.repeat(64)}`, provider: 'play', status: 'retryable',
    updatedAt: 1234, attempts: 1, credited: false, overdue: false, retryable: true, productId: undefined, failure: undefined } as const
  vi.mocked(recentOrders).mockResolvedValue({ more: false, orders: [order] })
  const result = await call({ ...body, action: 'orders' })
  expect(result).toMatchObject({ status: 200, headers: { 'Cache-Control': 'no-store' }, jsonBody: { orders: [{ reference: order.reference }] } })
  expect(recentOrders).toHaveBeenCalledWith(config, owner)
  expect(JSON.stringify(result.jsonBody)).not.toContain(owner)
  expect(result.jsonBody.orders[0]).not.toHaveProperty('retryable')
})

it('keeps Cosmos continuations and account-bound reward document IDs on the server', async () => {
  const grant = createRewardGrant({ userId: owner, sourceType: 'quest', sourceId: 'finish-quest', grantedAt: 1234,
    isTest: false, items: [{ kind: 'paint', rewardId: 'blue', quantity: 1 }] })
  const coverage = { nonPaint: 'recorded-provenance-and-claimed-gifts', paint: 'recorded-reward-transactions', historical: 'paint-and-claimed-cosmetic-gifts' }
  vi.mocked(listRewardProvenance).mockResolvedValueOnce({ items: [], includeTest: false, coverage, nextCursor: 'storage-cursor-one' })
    .mockResolvedValueOnce({ items: [grant], includeTest: false, coverage, nextCursor: 'storage-cursor-two' })
  const result = await call({ ...body, action: 'rewards', includeTest: false, page: 2 })
  expect(result).toMatchObject({ status: 200, jsonBody: { nextCursor: '3', items: [{ sourceId: 'finish-quest' }] } })
  expect(listRewardProvenance).toHaveBeenLastCalledWith(config, { userId: owner, cursor: 'storage-cursor-one', includeTest: false, version: 2 })
  expect(JSON.stringify(result.jsonBody)).not.toContain(owner)
  expect(JSON.stringify(result.jsonBody)).not.toContain('storage-cursor')
})
