import { afterEach, expect, it, vi } from 'vitest'
import { billingMode, orderMatchesMode, orderModeFilter } from '../src/billing/environment.js'
import { ownerTrialProduct, OWNER_TEST_PRODUCT_ID } from '../src/billing/ownerTrial.js'
import { stripeSettings, playSettings } from '../src/billing/deliveryConfig.js'

const config = { cosmosEndpoint: 'https://example.test/', databaseId: 'trackforge-prod', googleClientId: 'test' }

afterEach(() => vi.unstubAllEnvs())

it('requires the explicit owner-test mode and a valid server-configured price', () => {
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'live')
  vi.stubEnv('STRIPE_OWNER_TEST_PRICE_ID', 'price_Sandbox')
  expect(ownerTrialProduct()).toEqual([])
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  expect(ownerTrialProduct()).toMatchObject([{ id: OWNER_TEST_PRODUCT_ID, stripePriceId: 'price_Sandbox', coins: 100 }])
  vi.stubEnv('STRIPE_OWNER_TEST_PRICE_ID', 'invalid')
  expect(ownerTrialProduct()).toEqual([])
})

it('accepts only Stripe test credentials and the production database in owner-test mode', () => {
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_fixture')
  vi.stubEnv('STRIPE_SUCCESS_URL', 'https://example.test/')
  vi.stubEnv('STRIPE_CANCEL_URL', 'https://example.test/')
  vi.stubEnv('GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL', 'test@example.test')
  vi.stubEnv('GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY', 'test')
  vi.stubEnv('TRACKFORGE_BILLING_RETRY_KEY', Buffer.alloc(32, 17).toString('base64'))
  expect(billingMode(config)).toBe('owner-test')
  expect(billingMode({ ...config, databaseId: 'trackforge-billing-test' })).toBeUndefined()
  expect(stripeSettings(config)).toMatchObject({ testMode: true })
  expect(playSettings(config)).toBeUndefined()
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_fixture')
  expect(stripeSettings(config)).toBeUndefined()
})

it('scopes retry selection and order admission in both directions', () => {
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  expect(orderMatchesMode(config, OWNER_TEST_PRODUCT_ID)).toBe(true)
  expect(orderMatchesMode(config, 'pack')).toBe(false)
  expect(orderMatchesMode(config, undefined)).toBe(false)
  expect(orderModeFilter(config)).toContain('c.productId = "owner-test-coins-100"')
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'live')
  expect(orderMatchesMode(config, OWNER_TEST_PRODUCT_ID)).toBe(false)
  expect(orderMatchesMode(config, 'pack')).toBe(true)
  expect(orderMatchesMode(config, undefined)).toBe(true)
  expect(orderModeFilter(config)).toContain('c.productId != "owner-test-coins-100"')
})
