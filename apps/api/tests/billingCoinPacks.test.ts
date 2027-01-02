import { afterEach, expect, it, vi } from 'vitest'
import { checkedCatalog } from '../src/billing/catalog.js'
import { configuredCoinPacks } from '../src/billing/stripeCoinPacks.js'

const prices = {
  STRIPE_PRICE_COINS_100: 'price_Small',
  STRIPE_PRICE_COINS_550: 'price_Medium',
  STRIPE_PRICE_COINS_1200: 'price_Large',
  STRIPE_PRICE_COINS_3250: 'price_Biggest',
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('ships without products until price IDs are configured', () => {
  expect(configuredCoinPacks({})).toEqual({ products: [], invalidSettings: [] })
})

it('maps each Azure setting to its fixed grant and no Play SKU', () => {
  const result = configuredCoinPacks(prices)
  expect(result.invalidSettings).toEqual([])
  expect(checkedCatalog(result.products)).toEqual([
    { id: 'coins-100', kind: 'coins', coins: 100, stripePriceId: 'price_Small' },
    { id: 'coins-550', kind: 'coins', coins: 550, stripePriceId: 'price_Medium' },
    { id: 'coins-1200', kind: 'coins', coins: 1200, stripePriceId: 'price_Large' },
    { id: 'coins-3250', kind: 'coins', coins: 3250, stripePriceId: 'price_Biggest' },
  ])
})

it('independently disables missing and blank settings', () => {
  expect(configuredCoinPacks({ STRIPE_PRICE_COINS_100: ' price_Small ', STRIPE_PRICE_COINS_550: ' ' })).toEqual({
    products: [{ id: 'coins-100', kind: 'coins', coins: 100, stripePriceId: 'price_Small' }], invalidSettings: [],
  })
})

it('disables both sides of a duplicate and rejects invalid IDs without hiding another valid pack', () => {
  const result = configuredCoinPacks({
    STRIPE_PRICE_COINS_100: 'price_Duplicate', STRIPE_PRICE_COINS_550: 'price_Duplicate',
    STRIPE_PRICE_COINS_1200: 'prod_NotAPrice', STRIPE_PRICE_COINS_3250: 'price_Valid',
  })
  expect(result.products).toEqual([{ id: 'coins-3250', kind: 'coins', coins: 3250, stripePriceId: 'price_Valid' }])
  expect(result.invalidSettings).toEqual(expect.arrayContaining([
    'STRIPE_PRICE_COINS_100', 'STRIPE_PRICE_COINS_550', 'STRIPE_PRICE_COINS_1200',
  ]))
  expect(result.invalidSettings).toHaveLength(3)
})

it('still rejects duplicate configured Play IDs and invalid explicit mappings', () => {
  const [first, second] = configuredCoinPacks(prices).products
  if (!first || !second) throw new Error('Missing test products.')
  expect(() => checkedCatalog([{ ...first, playProductId: 'coins' }, { ...second, playProductId: 'coins' }])).toThrow()
  expect(() => checkedCatalog([{ ...first, playProductId: '' }])).toThrow()
})

it('enables live Stripe on production but not Play or test keys against production', async () => {
  vi.resetModules()
  for (const [key, value] of Object.entries({
    ...prices, TRACKFORGE_ENABLED: 'true', TRACKFORGE_BILLING_MODE: 'live',
    STRIPE_SECRET_KEY: 'sk_live_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
    STRIPE_SUCCESS_URL: 'https://game.example/', STRIPE_CANCEL_URL: 'https://game.example/',
    GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL: 'play@example.test', GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY: 'fixture',
    TRACKFORGE_BILLING_RETRY_KEY: Buffer.alloc(32, 17).toString('base64'),
  })) vi.stubEnv(key, value)
  const { billingActive, stripeSettings, playSettings } = await import('../src/billing/deliveryConfig.js')
  const config = { cosmosEndpoint: 'https://cosmos.example/', databaseId: 'trackforge-prod', googleClientId: 'client' }
  expect(billingActive()).toBe(true)
  expect(stripeSettings(config)?.secretKey).toBe('sk_live_fixture')
  expect(playSettings(config)).toBeUndefined()
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
  expect(stripeSettings(config)).toBeUndefined()
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'test')
  expect(stripeSettings(config)).toBeUndefined()
})

it('maps Google Play-only and mixed packs without requiring Stripe prices', () => {
  const result = configuredCoinPacks({
    GOOGLE_PLAY_PRODUCT_COINS_100: 'wheeligans_coins_100',
    GOOGLE_PLAY_PRODUCT_COINS_550: 'wheeligans_coins_550',
    STRIPE_PRICE_COINS_550: 'price_Medium',
  })
  expect(result.invalidSettings).toEqual([])
  expect(checkedCatalog(result.products)).toEqual([
    { id: 'coins-100', kind: 'coins', coins: 100, playProductId: 'wheeligans_coins_100' },
    { id: 'coins-550', kind: 'coins', coins: 550, stripePriceId: 'price_Medium', playProductId: 'wheeligans_coins_550' },
  ])
})

it('isolates invalid or duplicate Play IDs from valid Stripe prices and other Play packs', () => {
  const result = configuredCoinPacks({
    ...prices,
    GOOGLE_PLAY_PRODUCT_COINS_100: 'duplicate',
    GOOGLE_PLAY_PRODUCT_COINS_550: 'duplicate',
    GOOGLE_PLAY_PRODUCT_COINS_1200: 'INVALID!',
    GOOGLE_PLAY_PRODUCT_COINS_3250: 'wheeligans_coins_3250',
  })
  expect(result.invalidSettings).toEqual(expect.arrayContaining([
    'GOOGLE_PLAY_PRODUCT_COINS_100', 'GOOGLE_PLAY_PRODUCT_COINS_550', 'GOOGLE_PLAY_PRODUCT_COINS_1200',
  ]))
  expect(result.invalidSettings).toHaveLength(3)
  expect(checkedCatalog(result.products)).toEqual([
    { id: 'coins-100', kind: 'coins', coins: 100, stripePriceId: 'price_Small' },
    { id: 'coins-550', kind: 'coins', coins: 550, stripePriceId: 'price_Medium' },
    { id: 'coins-1200', kind: 'coins', coins: 1200, stripePriceId: 'price_Large' },
    { id: 'coins-3250', kind: 'coins', coins: 3250, stripePriceId: 'price_Biggest', playProductId: 'wheeligans_coins_3250' },
  ])
})

it('enables Play independently with a configured product and delivery credentials', async () => {
  vi.resetModules()
  for (const [key, value] of Object.entries({
    GOOGLE_PLAY_PRODUCT_COINS_100: 'wheeligans_coins_100', TRACKFORGE_ENABLED: 'true',
    TRACKFORGE_BILLING_MODE: 'live', GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL: 'play@example.test',
    GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY: 'fixture',
    TRACKFORGE_BILLING_RETRY_KEY: Buffer.alloc(32, 17).toString('base64'),
  })) vi.stubEnv(key, value)
  const { billingActive, playSettings } = await import('../src/billing/deliveryConfig.js')
  const config = { cosmosEndpoint: 'https://cosmos.example/', databaseId: 'trackforge-prod', googleClientId: 'client' }
  expect(billingActive()).toBe(true)
  expect(playSettings(config)?.play.clientEmail).toBe('play@example.test')
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'test')
  expect(playSettings(config)).toBeUndefined()
})
