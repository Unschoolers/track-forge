import { HttpRequest, HttpResponse, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { winterSeason } from '../../../src/domain/progression/seasonDefinition.js'
import { seasonAt } from '../src/admin/seasons/registry.js'
import { sessionPrincipal } from '../src/auth/deviceSessions.js'
import { verifyGoogleIdentity } from '../src/auth/googleIdentity.js'
import { billableProgress, fulfill } from '../src/billing/fulfillment.js'
import { acknowledgePlay, consumePlay, InvalidPlayPurchase, playAccountId, verifyPlay } from '../src/billing/play.js'
import { createCheckout, verifyCheckout } from '../src/billing/stripe.js'
import { HttpError } from '../src/http/http.js'
import { registerHttp } from '../src/infrastructure/monitoredFunctions.js'
import { createProgress } from '../src/progression/progress.js'
import { isRehearsalOwner } from '../src/progression/rehearsalOwner.js'
import '../src/billing/routes.js'

const items = vi.hoisted(() => ({
  coins: { kind: 'coins', id: 'coin-pack', coins: 100, stripePriceId: 'price_Coins', playProductId: 'coin_pack' },
  premium: { kind: 'premium', id: 'premium-pass', seasonId: 'b2b96da2-11f5-47ec-9d49-a875eb923937',
    stripePriceId: 'price_Premium', playProductId: 'premium_pass' },
}) as const)

vi.mock('../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../src/admin/seasons/registry.js', () => ({ seasonAt: vi.fn() }))
vi.mock('../src/auth/clientVersion.js', () => ({ requireCurrentClient: vi.fn() }))
vi.mock('../src/auth/deviceSessions.js', () => ({ sessionStore: vi.fn(), sessionPrincipal: vi.fn() }))
vi.mock('../src/auth/googleIdentity.js', () => ({ verifyGoogleIdentity: vi.fn() }))
vi.mock('../src/auth/guestLink.js', () => ({ admitLegacyGoogleSession: vi.fn() }))
vi.mock('../src/auth/identityStore.js', () => ({ authenticateGuestIdentity: async () => 'guest' }))
vi.mock('../src/billing/catalog.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/billing/catalog.js')>()
  const fixtures = [...actual.checkedCatalog(Object.values(items))]
  return {
    ...actual,
    products: fixtures,
    availableProducts: (...args: Parameters<typeof actual.availableProducts>) =>
      actual.availableProducts(args[0], args[1], args[2], fixtures),
  }
})
vi.mock('../src/billing/fulfillment.js', () => ({ billableProgress: vi.fn(), fulfill: vi.fn() }))
vi.mock('../src/billing/play.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/billing/play.js')>(),
  acknowledgePlay: vi.fn(),
  consumePlay: vi.fn(),
  verifyPlay: vi.fn(),
}))
vi.mock('../src/billing/stripe.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/billing/stripe.js')>(),
  createCheckout: vi.fn(),
  verifyCheckout: vi.fn(),
}))
vi.mock('../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../src/progression/rehearsalOwner.js', () => ({ isRehearsalOwner: vi.fn() }))

const routes = Object.fromEntries(vi.mocked(registerHttp).mock.calls.map(([, options]) => [options.route, options.handler]))
const config = { cosmosEndpoint: 'https://cosmos.example/', databaseId: 'trackforge-prod', googleClientId: 'client' }
const stripeConfig = {
  secretKey: 'sk_live_fixture', webhookSecret: 'whsec_fixture',
  successUrl: 'https://game.example/success', cancelUrl: 'https://game.example/cancel',
}
const playConfig = { clientEmail: 'billing@example.test', privateKey: 'key-fixture' }
const userId = '123'
const guestId = `guest_${'a'.repeat(32)}`
const token = 'play-token-fixture'
const requestId = 'b9333e55-ba3b-4948-90b5-0b46768f15ed'
const now = Date.UTC(2026, 11, 28)
const season = { ...winterSeason, id: items.premium.seasonId, advanced: true }
const checkoutUrl = 'https://checkout.stripe.example/session'
const auth = { authorization: 'Bearer tf1a.fixture' }

type Route = 'catalog' | 'checkout' | 'play' | 'webhook'
const accountRoutes = ['catalog', 'checkout', 'play'] as const

async function dispatch(
  route: Route,
  options: { provider?: string; raw?: string; headers?: Record<string, string>; method?: string } = {},
  context = new InvocationContext()
) {
  const path = `trackforge/billing/${route}`
  const handler = routes[path]
  if (!handler) throw new Error(`Missing route: ${path}`)
  const url = new URL(path, 'https://api.example/')
  if (options.provider) url.searchParams.set('provider', options.provider)
  const request = new HttpRequest({
    url: url.href,
    method: options.method ?? (route === 'catalog' ? 'GET' : 'POST'),
    headers: options.headers ?? (route === 'webhook' ? {} : auth),
    ...(options.raw === undefined ? {} : { body: { string: options.raw } }),
  })
  const result = await handler(request, context)
  if (result instanceof HttpResponse) throw new Error('Expected an Azure response initializer.')
  return result
}

function deferred() {
  let resolve: () => void
  const promise = new Promise<void>(finish => { resolve = finish })
  return { promise, resolve: () => resolve() }
}

beforeEach(() => {
  for (const [key, value] of Object.entries({
    TRACKFORGE_ENABLED: 'true', TRACKFORGE_SESSIONS_ENABLED: 'true',
    COSMOSDB_ENDPOINT: config.cosmosEndpoint, TRACKFORGE_COSMOS_DATABASE_ID: config.databaseId,
    TRACKFORGE_GOOGLE_CLIENT_ID: config.googleClientId,
    STRIPE_SECRET_KEY: stripeConfig.secretKey, STRIPE_WEBHOOK_SECRET: stripeConfig.webhookSecret,
    STRIPE_SUCCESS_URL: stripeConfig.successUrl, STRIPE_CANCEL_URL: stripeConfig.cancelUrl,
    GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL: playConfig.clientEmail, GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY: playConfig.privateKey,
  })) vi.stubEnv(key, value)
  vi.mocked(sessionPrincipal).mockResolvedValue({ userId, kind: 'registered' })
  vi.mocked(verifyGoogleIdentity).mockRejectedValue(new HttpError(401, 'Unauthorized.'))
  vi.mocked(billableProgress).mockResolvedValue(createProgress(userId, now))
  vi.mocked(seasonAt).mockResolvedValue(season)
  vi.mocked(isRehearsalOwner).mockResolvedValue(false)
  vi.mocked(createCheckout).mockResolvedValue(checkoutUrl)
  vi.mocked(fulfill).mockResolvedValue(undefined)
})

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

it.each(accountRoutes)('requires a registered account for %s before any billing work', async route => {
  await expect(dispatch(route, { headers: {} })).resolves.toMatchObject({ status: 401 })
  vi.mocked(sessionPrincipal).mockResolvedValue({ userId: guestId, kind: 'guest' })
  await expect(dispatch(route)).resolves.toMatchObject({
    status: 403, jsonBody: { error: 'Registered account required.' },
  })
  expect(billableProgress).not.toHaveBeenCalled()
  expect(createCheckout).not.toHaveBeenCalled()
  expect(verifyPlay).not.toHaveBeenCalled()
})

it('returns unavailable when the game is disabled, including on the webhook', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  for (const route of [...accountRoutes, 'webhook'] as const)
    await expect(dispatch(route)).resolves.toMatchObject({ status: 503 })
  expect(sessionPrincipal).not.toHaveBeenCalled()
  expect(verifyCheckout).not.toHaveBeenCalled()
})

it('withholds offers and blocks payment processing when providers are unavailable', async () => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
  vi.stubEnv('GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY', '')
  for (const provider of ['stripe', 'play'])
    await expect(dispatch('catalog', { provider })).resolves.toMatchObject({ status: 200, jsonBody: { offers: [] } })
  for (const route of ['checkout', 'play', 'webhook'] as const)
    await expect(dispatch(route, { raw: '{}' })).resolves.toMatchObject({ status: 503 })
  expect(billableProgress).not.toHaveBeenCalled()
  expect(createCheckout).not.toHaveBeenCalled()
  expect(verifyCheckout).not.toHaveBeenCalled()
  expect(verifyPlay).not.toHaveBeenCalled()
})

it('returns only the catalog fields and account binding appropriate to the selected provider', async () => {
  const coins = { id: items.coins.id, kind: 'coins', coins: items.coins.coins }
  const premium = { id: items.premium.id, kind: 'premium', seasonId: items.premium.seasonId }
  expect((await dispatch('catalog', { provider: 'stripe' })).jsonBody).toEqual({ offers: [coins, premium] })
  expect((await dispatch('catalog', { provider: 'play' })).jsonBody).toEqual({
    accountId: playAccountId(userId),
    offers: [{ ...coins, playProductId: items.coins.playProductId }, { ...premium, playProductId: items.premium.playProductId }],
  })
  expect((await dispatch('catalog', { provider: 'unknown' })).jsonBody).toEqual({ offers: [] })
  vi.mocked(isRehearsalOwner).mockResolvedValue(true)
  expect((await dispatch('catalog', { provider: 'stripe' })).jsonBody).toEqual({ offers: [coins] })
})

it('starts Stripe checkout with the server price and authenticated player despite client-supplied overrides', async () => {
  const raw = JSON.stringify({ id: items.premium.id, requestId, userId: 'other-player', priceId: items.coins.stripePriceId,
    coins: 99_999, successUrl: 'https://untrusted.example' })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 200, jsonBody: { url: checkoutUrl } })
  expect(createCheckout).toHaveBeenCalledExactlyOnceWith(stripeConfig, {
    userId, packId: items.premium.id, priceId: items.premium.stripePriceId, requestId,
  })
})

it.each([
  { raw: JSON.stringify({ id: 'unknown', requestId }), status: 409, reason: 'unknown offer' },
  { raw: JSON.stringify({ id: items.coins.id, requestId: 'invalid' }), status: 400, reason: 'invalid request ID' },
  { raw: '[]', status: 400, reason: 'non-object JSON' },
  { raw: JSON.stringify({ id: 'x'.repeat(4096), requestId }), status: 413, reason: 'oversized body' },
])('rejects Stripe checkout with $reason', async ({ raw, status }) => {
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status })
  expect(createCheckout).not.toHaveBeenCalled()
})

it('passes raw Stripe webhook bytes and fulfills only the verified catalog offer', async () => {
  const raw = '{ "event": "fixture" }'
  vi.mocked(verifyCheckout).mockResolvedValue({
    sessionId: 'cs_fixture', userId, packId: items.coins.id, priceId: items.coins.stripePriceId, created: now / 1000,
  })
  await expect(dispatch('webhook', { raw, headers: { 'stripe-signature': 'fixture-signature' } })).resolves.toMatchObject({
    status: 200, jsonBody: { received: true },
  })
  expect(verifyCheckout).toHaveBeenCalledExactlyOnceWith(stripeConfig, raw, 'fixture-signature')
  expect(sessionPrincipal).not.toHaveBeenCalled()
  expect(verifyGoogleIdentity).not.toHaveBeenCalled()
  expect(fulfill).toHaveBeenCalledExactlyOnceWith(config, {
    product: items.coins, userId, provider: 'stripe', reference: 'cs_fixture', purchasedAt: now,
  })
})

it('rejects a mismatched verified Stripe price without fulfillment', async () => {
  vi.mocked(verifyCheckout).mockResolvedValue({
    sessionId: 'cs_fixture', userId, packId: items.coins.id, priceId: items.premium.stripePriceId, created: now / 1000,
  })
  await expect(dispatch('webhook', { raw: '{}' })).resolves.toMatchObject({ status: 400, jsonBody: { error: 'Invalid payment.' } })
  expect(fulfill).not.toHaveBeenCalled()
})

it('leaves a pending Play payment untouched despite client claims of completion', async () => {
  vi.mocked(verifyPlay).mockResolvedValue(null)
  const raw = JSON.stringify({ token, purchaseState: 'PURCHASED', productId: items.premium.playProductId, userId: 'other' })
  await expect(dispatch('play', { raw })).resolves.toMatchObject({ status: 200, jsonBody: { status: 'pending' } })
  expect(verifyPlay).toHaveBeenCalledExactlyOnceWith(playConfig, token, userId)
  expect(fulfill).not.toHaveBeenCalled()
  expect(acknowledgePlay).not.toHaveBeenCalled()
  expect(consumePlay).not.toHaveBeenCalled()
})

it('rejects invalid tokens and verified product IDs outside the catalog', async () => {
  await expect(dispatch('play', { raw: JSON.stringify({ token: ' ' }) })).resolves.toMatchObject({ status: 400 })
  expect(verifyPlay).not.toHaveBeenCalled()
  vi.mocked(verifyPlay).mockRejectedValueOnce(new InvalidPlayPurchase())
  const raw = JSON.stringify({ token })
  await expect(dispatch('play', { raw })).resolves.toMatchObject({ status: 400, jsonBody: { error: 'Invalid payment.' } })
  vi.mocked(verifyPlay).mockResolvedValue({
    productId: 'unknown', consumed: false, acknowledged: false, completedAt: now,
  })
  await expect(dispatch('play', { raw })).resolves.toMatchObject({ status: 400, jsonBody: { error: 'Invalid payment.' } })
  expect(fulfill).not.toHaveBeenCalled()
})

it.each(['coins', 'premium'] as const)('awaits the %s grant before finalizing the Play purchase', async kind => {
  const product = items[kind]
  const finish = kind === 'coins' ? consumePlay : acknowledgePlay
  const other = kind === 'coins' ? acknowledgePlay : consumePlay
  vi.mocked(verifyPlay).mockResolvedValue({
    productId: product.playProductId, consumed: false, acknowledged: kind === 'coins', completedAt: now,
  })
  const started = deferred()
  const grant = deferred()
  vi.mocked(fulfill).mockImplementationOnce(() => {
    started.resolve()
    return grant.promise
  })

  const request = dispatch('play', { raw: JSON.stringify({ token, productId: 'client-supplied-id', coins: 99_999 }) })
  await Promise.race([started.promise, request])
  try {
    expect(fulfill).toHaveBeenCalledExactlyOnceWith(config, {
      product, userId, provider: 'play', reference: token, purchasedAt: now, finalized: false,
    })
    expect(finish).not.toHaveBeenCalled()
  } finally {
    grant.resolve()
  }
  await expect(request).resolves.toMatchObject({ status: 200, jsonBody: { status: 'credited' } })
  expect(finish).toHaveBeenCalledExactlyOnceWith(playConfig, token, product.playProductId)
  expect(other).not.toHaveBeenCalled()
})

it.each(['coins', 'premium'] as const)('checks the receipt for already finalized %s without finalizing again', async kind => {
  const product = items[kind]
  vi.mocked(verifyPlay).mockResolvedValue({
    productId: product.playProductId, consumed: kind === 'coins', acknowledged: true, completedAt: now,
  })
  await expect(dispatch('play', { raw: JSON.stringify({ token }) })).resolves.toMatchObject({
    status: 200, jsonBody: { status: 'credited' },
  })
  expect(fulfill).toHaveBeenCalledExactlyOnceWith(config, {
    product, userId, provider: 'play', reference: token, purchasedAt: now, finalized: true,
  })
  expect(consumePlay).not.toHaveBeenCalled()
  expect(acknowledgePlay).not.toHaveBeenCalled()
})

it('does not finalize on a failed grant, and returns a retryable error when finalization fails', async () => {
  vi.mocked(verifyPlay).mockResolvedValue({
    productId: items.coins.playProductId, consumed: false, acknowledged: false, completedAt: now,
  })
  const context = new InvocationContext({ invocationId: 'billing-test' })
  const log = vi.spyOn(context, 'error').mockImplementation(() => {})
  const raw = JSON.stringify({ token })
  vi.mocked(fulfill).mockRejectedValueOnce(new Error('Storage unavailable.'))
  await expect(dispatch('play', { raw }, context)).resolves.toMatchObject({ status: 503 })
  expect(consumePlay).not.toHaveBeenCalled()

  vi.mocked(consumePlay).mockRejectedValueOnce(new Error(`Provider request failed for ${token}`))
  await expect(dispatch('play', { raw }, context)).resolves.toMatchObject({
    status: 503, jsonBody: { error: 'Could not confirm payment.' },
  })
  expect(fulfill).toHaveBeenCalledTimes(2)
  expect(consumePlay).toHaveBeenCalledTimes(1)
  expect(log).toHaveBeenLastCalledWith('Billing request failed', { route: 'play', invocationId: 'billing-test' })
})
