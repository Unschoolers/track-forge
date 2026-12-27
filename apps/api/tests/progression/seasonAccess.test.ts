import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Product } from '../../src/billing/catalog.js'
import { ownerSeasonAccess } from '../../src/progression/rehearsalOwner.js'
import { seasonAccess } from '../../src/progression/seasonAccess.js'
import { seasonAt } from '../../src/admin/seasons/registry.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'

vi.mock('../../src/admin/seasons/registry.js', () => ({ seasonAt: vi.fn() }))
const products = vi.hoisted(() => [] as Product[])
vi.mock('../../src/billing/catalog.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/billing/catalog.js')>(), products,
}))
vi.mock('../../src/progression/rehearsalOwner.js', () => ({ ownerSeasonAccess: vi.fn() }))
const config: ApiConfig = { databaseId: 'trackforge-prod', cosmosEndpoint: 'https://cosmos.example/', googleClientId: 'client' }
beforeEach(() => {
  vi.resetAllMocks()
  products.length = 0
  vi.mocked(ownerSeasonAccess).mockResolvedValue({})
})
afterEach(() => vi.unstubAllEnvs())
it('keeps guests off the season registry and attaches the active release to registered snapshots only', async () => {
  const now = winterSeason.endsAt
  const account = { kind: 'registered' as const, userId: '123' }
  await expect(seasonAccess(config, { ...account, kind: 'guest' }, now)).resolves.toEqual({})
  expect(seasonAt).not.toHaveBeenCalled()
  await expect(seasonAccess(config, account, now)).resolves.toEqual({})
  const season = { ...winterSeason, id: 'b2b96da2-11f5-47ec-9d49-a875eb923937', title: 'Night run' }
  vi.mocked(seasonAt).mockResolvedValueOnce(season)
  await expect(seasonAccess(config, account, now)).resolves.toEqual({ currentSeason: season })
  expect(seasonAt).toHaveBeenCalledWith(config, now)
})

it('announces configured billing only to a registered owner during Stripe test rollout', async () => {
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
  vi.stubEnv('STRIPE_OWNER_TEST_PRICE_ID', 'price_test')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_fixture')
  vi.stubEnv('STRIPE_SUCCESS_URL', 'https://game.example/success')
  vi.stubEnv('STRIPE_CANCEL_URL', 'https://game.example/cancel')
  const now = winterSeason.endsAt
  const owner = { kind: 'registered' as const, userId: '123' }
  vi.mocked(ownerSeasonAccess).mockResolvedValue({ ownerPremium: true })
  await expect(seasonAccess(config, owner, now)).resolves.toEqual({ ownerPremium: true })

  products.push({ kind: 'coins', id: 'owner-test-coins-100', coins: 100, stripePriceId: 'price_test', playProductId: 'test_pack' })
  await expect(seasonAccess(config, owner, now)).resolves.toEqual({ ownerPremium: true, billingAvailable: true })

  vi.mocked(ownerSeasonAccess).mockResolvedValue({})
  await expect(seasonAccess(config, { ...owner, userId: '456' }, now)).resolves.toEqual({})
  await expect(seasonAccess(config, { ...owner, kind: 'guest' }, now)).resolves.toEqual({})
  vi.mocked(ownerSeasonAccess).mockResolvedValue({ ownerPremium: true })
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_fixture')
  await expect(seasonAccess(config, owner, now)).resolves.toEqual({ ownerPremium: true })
  vi.mocked(ownerSeasonAccess).mockResolvedValue({})
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'live')
  products[0] = { kind: 'coins', id: 'coins-100', coins: 100, stripePriceId: 'price_live', playProductId: 'coins_100' }
  await expect(seasonAccess(config, { ...owner, userId: '456' }, now)).resolves.toEqual({ billingAvailable: true })
})
