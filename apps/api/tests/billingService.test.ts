import type { OperationInput, SqlQuerySpec } from '@azure/cosmos'
import { HttpRequest, HttpResponse, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { winterSeason } from '../../../src/domain/progression/seasonDefinition.js'
import { seasonAt } from '../src/admin/seasons/registry.js'
import { sessionPrincipal } from '../src/auth/deviceSessions.js'
import { verifyGoogleIdentity } from '../src/auth/googleIdentity.js'
import { billableProgress, fulfill } from '../src/billing/fulfillment.js'
import { orderKey } from '../src/billing/orders.js'
import { acknowledgePlay, consumePlay, InvalidPlayPurchase, playAccountId, verifyPlay } from '../src/billing/play.js'
import { verifyPlayNotification } from '../src/billing/playNotifications.js'
import { retryDue, retryOrder } from '../src/billing/retry.js'
import { createCheckout, inspectStripeCheckout, readStripeCheckoutNotice } from '../src/billing/stripe.js'
import { verifyStripeReview } from '../src/billing/stripeNotifications.js'
import { HttpError } from '../src/http/http.js'
import { registerHttp } from '../src/infrastructure/monitoredFunctions.js'
import { createProgress } from '../src/progression/progress.js'
import { isRehearsalOwner } from '../src/progression/rehearsalOwner.js'
import '../src/billing/routes.js'

const items = vi.hoisted(() => ({
  coins: { kind: 'coins', id: 'coin-pack', coins: 100, stripePriceId: 'price_Coins', playProductId: 'coin_pack' },
  trial: { kind: 'coins', id: 'owner-test-coins-100', coins: 100, stripePriceId: 'price_Trial', playProductId: 'trial_coin_pack' },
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
  const fixtures = actual.checkedCatalog([items.coins, items.premium])
  const trial = actual.checkedCatalog([items.trial])
  const activeCatalog = () => process.env.TRACKFORGE_BILLING_MODE === 'owner-test' ? trial : fixtures
  return { ...actual, get products() { return activeCatalog() },
    availableProducts: (...args: Parameters<typeof actual.availableProducts>) =>
      actual.availableProducts(args[0], args[1], args[2], activeCatalog()) }
})
vi.mock('../src/billing/fulfillment.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/billing/fulfillment.js')>(), billableProgress: vi.fn(), fulfill: vi.fn(),
}))
vi.mock('../src/billing/play.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/billing/play.js')>(),
  acknowledgePlay: vi.fn(), consumePlay: vi.fn(), verifyPlay: vi.fn(),
}))
vi.mock('../src/billing/playNotifications.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/billing/playNotifications.js')>(), verifyPlayNotification: vi.fn(),
}))
vi.mock('../src/billing/stripe.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/billing/stripe.js')>(),
  createCheckout: vi.fn(), inspectStripeCheckout: vi.fn(), readStripeCheckoutNotice: vi.fn(),
}))
vi.mock('../src/billing/stripeNotifications.js', () => ({ verifyStripeReview: vi.fn() }))
vi.mock('../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item: ledgerItem, items: { batch: ledgerBatch, query: ledgerQuery } }),
}))
vi.mock('../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../src/progression/rehearsalOwner.js', () => ({ isRehearsalOwner: vi.fn() }))

const routes = Object.fromEntries(vi.mocked(registerHttp).mock.calls.map(([, options]) => [options.route, options.handler]))
const config = { cosmosEndpoint: 'https://cosmos.example/', databaseId: 'trackforge-prod', googleClientId: 'client' }
const stripeConfig = { secretKey: 'sk_live_fixture', webhookSecret: 'whsec_fixture',
  successUrl: 'https://game.example/success', cancelUrl: 'https://game.example/cancel' }
const playConfig = { clientEmail: 'billing@example.test', privateKey: 'key-fixture' }
const userId = '123'
const token = 'play-token-fixture'
const requestId = 'b9333e55-ba3b-4948-90b5-0b46768f15ed'
const now = Date.UTC(2026, 11, 28)
const expiresAt = Math.ceil((now + 31 * 60_000) / 1000)
const season = { ...winterSeason, id: items.premium.seasonId, advanced: true }
const checkoutUrl = 'https://checkout.stripe.example/session'
const auth = { authorization: 'Bearer tf1a.fixture' }
const sessionId = 'cs_fixture'
const stripePayment = { sessionId, userId, packId: items.coins.id, requestId,
  paymentIntentId: 'pi_fixture', amount: 299, currency: 'cad' } as const
const stripeNotice = { ...stripePayment, kind: 'paid', eventId: 'evt_fixture', occurredAt: now } as const
const stripeVerified = { ...stripePayment, status: 'paid', priceId: items.coins.stripePriceId,
  created: now / 1000, amountMinor: 299 } as const
const verifiedCoins = { productId: items.coins.playProductId, consumed: false, acknowledged: false, completedAt: now }

type Row = Record<string, unknown> & { id: string; userId: string; _etag: string }
const ledger = new Map<string, Row>()
let ledgerVersion = 0

function ledgerKey(owner: string, id: string) {
  return `${owner}:${id}`
}

function ledgerItem(id: string, owner: string) {
  return { read: async () => ({ resource: structuredClone(ledger.get(ledgerKey(owner, id))) }) }
}

function ledgerQuery({ parameters }: SqlQuerySpec, options: { partitionKey?: string }) {
  const values = Object.fromEntries(parameters?.map(value => [value.name, value.value]) ?? [])
  return { fetchAll: async () => ({ resources: [...ledger.values()].filter(row => {
    if (options.partitionKey) return row.userId === options.partitionKey && row.provider === values['@provider'] &&
      ['pending', 'retryable', 'credited-unfinalized', 'review'].includes(String(row.status))
    if (values['@id']) return row.id === values['@id']
    const due = values['@now']
    return typeof due === 'number' && typeof row.nextAttemptAt === 'number' && row.nextAttemptAt <= due
  }) }) }
}

function ledgerChange(op: OperationInput, owner: string) {
  if (op.operationType === 'Create') {
    const { id, userId: rowUserId } = op.resourceBody
    if (typeof id !== 'string' || rowUserId !== owner) throw new Error('Invalid test partition.')
    return { row: { ...op.resourceBody, id, userId: owner }, status: ledger.has(ledgerKey(owner, id)) ? 409 : 0 }
  }
  if (op.operationType !== 'Replace' && op.operationType !== 'Patch') throw new Error('Unexpected test operation.')
  const current = ledger.get(ledgerKey(owner, op.id))
  if (!current || current._etag !== op.ifMatch) return { status: 412 }
  if (op.operationType === 'Replace') return { status: 0, row: { ...op.resourceBody, id: current.id, userId: owner } }
  return { status: 0, row: current }
}

async function ledgerBatch(operations: OperationInput[], owner: string) {
  const changes = operations.map(operation => ledgerChange(operation, owner))
  if (changes.some(change => change.status)) return { result: changes.map(change => ({ statusCode: change.status || 424 })) }
  for (const { row } of changes) {
    if (row) ledger.set(ledgerKey(row.userId, row.id), { ...structuredClone(row), _etag: String(++ledgerVersion) })
  }
  return { result: changes.map(() => ({ statusCode: 200 })) }
}

function storedOrder(provider: 'stripe' | 'play', reference: string) {
  return ledger.get(ledgerKey(userId, orderKey(provider, reference)))
}

async function dispatch(route: string, options: { provider?: string; raw?: string; headers?: Record<string, string> } = {}) {
  const path = `trackforge/billing/${route}`
  const handler = routes[path]
  if (!handler) throw new Error(`Missing route: ${path}`)
  const url = new URL(path, 'https://api.example/')
  if (options.provider) url.searchParams.set('provider', options.provider)
  const request = new HttpRequest({ url: url.href, method: route === 'catalog' ? 'GET' : 'POST',
    headers: options.headers ?? (route === 'webhook' ? {} : auth),
    ...(options.raw === undefined ? {} : { body: { string: options.raw } }) })
  const result = await handler(request, new InvocationContext())
  if (result instanceof HttpResponse) throw new Error('Expected an Azure response initializer.')
  return result
}

beforeEach(() => {
  ledger.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  for (const [key, value] of Object.entries({
    TRACKFORGE_ENABLED: 'true', TRACKFORGE_SESSIONS_ENABLED: 'true', TRACKFORGE_BILLING_MODE: 'live',
    COSMOSDB_ENDPOINT: config.cosmosEndpoint, TRACKFORGE_COSMOS_DATABASE_ID: config.databaseId,
    TRACKFORGE_GOOGLE_CLIENT_ID: config.googleClientId, TRACKFORGE_BILLING_RETRY_KEY: Buffer.alloc(32, 17).toString('base64'),
    STRIPE_SECRET_KEY: stripeConfig.secretKey, STRIPE_WEBHOOK_SECRET: stripeConfig.webhookSecret,
    STRIPE_SUCCESS_URL: stripeConfig.successUrl, STRIPE_CANCEL_URL: stripeConfig.cancelUrl,
    GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL: playConfig.clientEmail, GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY: playConfig.privateKey,
    GOOGLE_PLAY_RTDN_AUDIENCE: 'rtdn-audience', GOOGLE_PLAY_RTDN_EMAIL: 'push@example.test',
  })) vi.stubEnv(key, value)
  vi.mocked(sessionPrincipal).mockResolvedValue({ userId, kind: 'registered' })
  vi.mocked(verifyGoogleIdentity).mockRejectedValue(new HttpError(401, 'Unauthorized.'))
  const progress = { ...createProgress(userId, now), _etag: String(++ledgerVersion) }
  ledger.set(ledgerKey(userId, progress.id), progress)
  vi.mocked(billableProgress).mockImplementation(async (_config, owner) => {
    const stored = await ledgerItem('progress', owner).read()
    return { ...createProgress(owner, now), _etag: stored.resource?._etag }
  })
  vi.mocked(seasonAt).mockResolvedValue(season)
  vi.mocked(isRehearsalOwner).mockResolvedValue(false)
  vi.mocked(createCheckout).mockResolvedValue({ url: checkoutUrl, sessionId, expiresAt })
  vi.mocked(inspectStripeCheckout).mockResolvedValue({ status: 'pending' })
  vi.mocked(verifyStripeReview).mockResolvedValue(null)
  vi.mocked(fulfill).mockResolvedValue(undefined)
})

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it.each(['catalog', 'checkout', 'play', 'reserve', 'cancel'])('requires a registered account before %s work', async route => {
  await expect(dispatch(route, { headers: {} })).resolves.toMatchObject({ status: 401 })
  vi.mocked(sessionPrincipal).mockResolvedValue({ userId: `guest_${'a'.repeat(32)}`, kind: 'guest' })
  await expect(dispatch(route)).resolves.toMatchObject({ status: 403 })
  expect(billableProgress).not.toHaveBeenCalled()
  expect(createCheckout).not.toHaveBeenCalled()
  expect(verifyPlay).not.toHaveBeenCalled()
})

it('disables all routes and background work when the game is disabled', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  for (const route of ['catalog', 'checkout', 'play', 'webhook', 'reserve', 'cancel', 'notifications/play'])
    await expect(dispatch(route)).resolves.toMatchObject({ status: 503 })
  await expect(retryDue(config)).resolves.toEqual({ processed: 0, failed: 0 })
  expect(sessionPrincipal).not.toHaveBeenCalled()
  expect(readStripeCheckoutNotice).not.toHaveBeenCalled()
})

it('withholds offers and blocks payment processing when providers are unavailable', async () => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
  vi.stubEnv('GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY', '')
  for (const provider of ['stripe', 'play'])
    await expect(dispatch('catalog', { provider })).resolves.toMatchObject({ status: 200, jsonBody: { offers: [] } })
  for (const route of ['checkout', 'play', 'webhook'])
    await expect(dispatch(route, { raw: '{}' })).resolves.toMatchObject({ status: 503 })
  expect(billableProgress).not.toHaveBeenCalled()
  expect(createCheckout).not.toHaveBeenCalled()
  expect(verifyPlay).not.toHaveBeenCalled()
})

it('publishes only the catalog fields and account binding appropriate to the selected provider', async () => {
  const coins = { id: items.coins.id, kind: 'coins', coins: items.coins.coins }
  const premium = { id: items.premium.id, kind: 'premium', seasonId: items.premium.seasonId }
  expect((await dispatch('catalog', { provider: 'stripe' })).jsonBody).toEqual({ offers: [coins, premium] })
  expect((await dispatch('catalog', { provider: 'play' })).jsonBody).toEqual({ accountId: playAccountId(userId),
    offers: [{ ...coins, playProductId: items.coins.playProductId }, { ...premium, playProductId: items.premium.playProductId }] })
  expect((await dispatch('catalog', { provider: 'unknown' })).jsonBody).toEqual({ offers: [] })
  vi.mocked(isRehearsalOwner).mockResolvedValue(true)
  expect((await dispatch('catalog', { provider: 'stripe' })).jsonBody).toEqual({ offers: [coins] })
})

it('starts Stripe checkout using authenticated player and server product, ignoring client overrides', async () => {
  const raw = JSON.stringify({ id: items.premium.id, requestId, userId: 'other-player', priceId: items.coins.stripePriceId,
    coins: 99_999, successUrl: 'https://untrusted.example' })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 200, jsonBody: { url: checkoutUrl } })
  expect(createCheckout).toHaveBeenCalledExactlyOnceWith(stripeConfig, {
    userId, packId: items.premium.id, priceId: items.premium.stripePriceId, requestId, expiresAt,
  })
})

it.each([
  { raw: JSON.stringify({ id: 'unknown', requestId }), status: 409 },
  { raw: JSON.stringify({ id: items.coins.id, requestId: 'invalid' }), status: 400 },
  { raw: '[]', status: 400 },
  { raw: JSON.stringify({ id: 'x'.repeat(4096), requestId }), status: 413 },
])('rejects checkout with a $status response', async ({ raw, status }) => {
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status })
  expect(createCheckout).not.toHaveBeenCalled()
})

it('passes raw Stripe bytes and fulfills only the authoritative product with its settled amount', async () => {
  const raw = '{ "event": "fixture" }'
  vi.mocked(readStripeCheckoutNotice).mockReturnValue(stripeNotice)
  vi.mocked(inspectStripeCheckout).mockResolvedValue(stripeVerified)
  await expect(dispatch('webhook', { raw, headers: { 'stripe-signature': 'fixture-signature' } })).resolves.toMatchObject({
    status: 200, jsonBody: { received: true },
  })
  expect(readStripeCheckoutNotice).toHaveBeenCalledExactlyOnceWith(stripeConfig, raw, 'fixture-signature')
  expect(sessionPrincipal).not.toHaveBeenCalled()
  expect(verifyGoogleIdentity).not.toHaveBeenCalled()
  expect(fulfill).toHaveBeenCalledExactlyOnceWith(config, {
    product: items.coins, userId, provider: 'stripe', reference: sessionId, purchasedAt: now,
    amount: { currency: 'cad', amountMinor: 299 },
  }, expect.objectContaining({ operation: expect.any(Function) }))
  expect(storedOrder('stripe', sessionId)).toMatchObject({ status: 'delivered', creditedAt: now, currency: 'cad', amountMinor: 299 })
})

it('keeps a mismatched verified Stripe price for review without fulfillment', async () => {
  vi.mocked(readStripeCheckoutNotice).mockReturnValue(stripeNotice)
  vi.mocked(inspectStripeCheckout).mockResolvedValue({ ...stripeVerified, priceId: items.premium.stripePriceId })
  await expect(dispatch('webhook', { raw: '{}' })).resolves.toMatchObject({ status: 200 })
  expect(fulfill).not.toHaveBeenCalled()
  expect(storedOrder('stripe', sessionId)).toMatchObject({ status: 'review', failure: 'unknown-product' })
})

it('records a pending Play payment and leaves the inventory untouched despite client claims', async () => {
  vi.mocked(verifyPlay).mockResolvedValue(null)
  const raw = JSON.stringify({ token, purchaseState: 'PURCHASED', productId: items.premium.playProductId, userId: 'other' })
  await expect(dispatch('play', { raw })).resolves.toMatchObject({ status: 200,
    jsonBody: { status: 'pending', reference: orderKey('play', token) } })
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
  await expect(dispatch('play', { raw })).resolves.toMatchObject({ status: 400 })
  vi.mocked(verifyPlay).mockResolvedValue({ ...verifiedCoins, productId: 'unknown' })
  await expect(dispatch('play', { raw })).resolves.toMatchObject({ status: 400 })
  expect(fulfill).not.toHaveBeenCalled()
})

it.each(['coins', 'premium'] as const)('awaits the %s grant before finalizing the Play purchase', async kind => {
  const product = items[kind]
  const finish = kind === 'coins' ? consumePlay : acknowledgePlay
  const other = kind === 'coins' ? acknowledgePlay : consumePlay
  vi.mocked(verifyPlay).mockResolvedValue({ ...verifiedCoins, productId: product.playProductId })
  const started = Promise.withResolvers<void>()
  const grant = Promise.withResolvers<void>()
  vi.mocked(fulfill).mockImplementationOnce(() => { started.resolve(); return grant.promise })
  const request = dispatch('play', { raw: JSON.stringify({ token, productId: 'client-supplied-id', coins: 99_999 }) })
  await Promise.race([started.promise, request])
  try {
    expect(fulfill).toHaveBeenCalledExactlyOnceWith(config, {
      product, userId, provider: 'play', reference: token, purchasedAt: now, finalized: false,
    }, expect.objectContaining({ operation: expect.any(Function) }))
    expect(finish).not.toHaveBeenCalled()
  } finally {
    grant.resolve()
  }
  await expect(request).resolves.toMatchObject({ status: 200, jsonBody: { status: 'credited', reference: orderKey('play', token) } })
  expect(finish).toHaveBeenCalledExactlyOnceWith(playConfig, token, product.playProductId)
  expect(other).not.toHaveBeenCalled()
})

it.each(['coins', 'premium'] as const)('checks the receipt for already finalized %s without finalizing again', async kind => {
  const product = items[kind]
  vi.mocked(verifyPlay).mockResolvedValue({ ...verifiedCoins, productId: product.playProductId, consumed: kind === 'coins', acknowledged: true })
  await expect(dispatch('play', { raw: JSON.stringify({ token }) })).resolves.toMatchObject({
    status: 200, jsonBody: { status: 'credited', reference: orderKey('play', token) },
  })
  expect(fulfill).toHaveBeenCalledExactlyOnceWith(config, {
    product, userId, provider: 'play', reference: token, purchasedAt: now, finalized: true,
  }, expect.objectContaining({ operation: expect.any(Function) }))
  expect(consumePlay).not.toHaveBeenCalled()
  expect(acknowledgePlay).not.toHaveBeenCalled()
})

it('backs off durable failures, keeps the token encrypted, and recovers Play finalization', async () => {
  vi.mocked(verifyPlay).mockResolvedValue(verifiedCoins)
  const raw = JSON.stringify({ token })
  vi.mocked(fulfill).mockRejectedValueOnce(new Error('Storage unavailable.'))
  await expect(dispatch('play', { raw })).resolves.toMatchObject({
    status: 200, jsonBody: { status: 'retrying', reference: orderKey('play', token) },
  })
  expect(storedOrder('play', token)).toMatchObject({ status: 'retryable', attempts: 1, nextAttemptAt: now + 60_000 })
  expect(JSON.stringify(storedOrder('play', token))).not.toContain(token)
  expect(consumePlay).not.toHaveBeenCalled()
  await retryDue(config, now + 1)
  expect(fulfill).toHaveBeenCalledTimes(1)

  vi.mocked(consumePlay).mockRejectedValueOnce(new Error(`Provider request failed for ${token}`))
  vi.setSystemTime(now + 60_000)
  await expect(retryDue(config)).resolves.toEqual({ processed: 1, failed: 0 })
  expect(storedOrder('play', token)).toMatchObject({ status: 'credited-unfinalized', attempts: 2,
    failure: 'finalization-unavailable', nextAttemptAt: now + 180_000 })
  expect(JSON.stringify(storedOrder('play', token))).not.toContain(token)

  vi.mocked(verifyPlay).mockResolvedValue({ ...verifiedCoins, consumed: true, acknowledged: true })
  vi.setSystemTime(now + 180_000)
  await expect(retryDue(config)).resolves.toEqual({ processed: 1, failed: 0 })
  expect(storedOrder('play', token)).toMatchObject({ status: 'delivered', creditedAt: now + 60_000 })
  expect(storedOrder('play', token)).not.toHaveProperty('sealedToken')
  expect(consumePlay).toHaveBeenCalledTimes(1)
})

it('keeps one Premium reservation across channels and permits a different checkout after explicit cancellation', async () => {
  const raw = JSON.stringify({ id: items.premium.id, requestId })
  await expect(dispatch('reserve', { raw })).resolves.toMatchObject({ status: 200, jsonBody: { status: 'reserved' } })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 409 })
  expect(createCheckout).not.toHaveBeenCalled()
  await expect(dispatch('cancel', { raw })).resolves.toMatchObject({ status: 200, jsonBody: { status: 'cancelled' } })
  await expect(dispatch('checkout', { raw: JSON.stringify({ id: items.premium.id, requestId: 'b9333e55-ba3b-4948-90b5-0b46768f15e3' }) }))
    .resolves.toMatchObject({ status: 200, jsonBody: { url: checkoutUrl } })
})

it('resumes only the authenticated player’s open Stripe session without creating a new session', async () => {
  const raw = JSON.stringify({ id: items.coins.id, requestId })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 200 })
  vi.mocked(inspectStripeCheckout).mockResolvedValue({ status: 'pending', openUrl: checkoutUrl, openPriceId: items.coins.stripePriceId })
  const resume = JSON.stringify({ id: items.coins.id, requestId, reference: orderKey('stripe', sessionId) })
  await expect(dispatch('checkout', { raw: resume })).resolves.toMatchObject({ status: 200, jsonBody: { url: checkoutUrl } })
  expect(createCheckout).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(storedOrder('stripe', sessionId))).not.toContain(checkoutUrl)
  vi.mocked(sessionPrincipal).mockResolvedValue({ userId: '234', kind: 'registered' })
  await expect(dispatch('checkout', { raw: resume })).resolves.toMatchObject({ status: 409 })
})

it('recovers Play through a verified account-mapped notification and preserves credit on a reversal', async () => {
  await dispatch('catalog', { provider: 'play' })
  vi.mocked(verifyPlayNotification).mockResolvedValue({
    provider: 'play', reason: 'purchased', eventId: 'first', reference: token, occurredAt: now,
    accountId: playAccountId(userId), productId: items.coins.playProductId,
  })
  vi.mocked(verifyPlay).mockResolvedValue(verifiedCoins)
  await expect(dispatch('notifications/play')).resolves.toMatchObject({ status: 200 })
  expect(storedOrder('play', token)).toMatchObject({ status: 'delivered', creditedAt: now })
  vi.mocked(verifyPlayNotification).mockResolvedValue({
    provider: 'play', reason: 'voided', eventId: 'second', reference: token, occurredAt: now,
  })
  await expect(dispatch('notifications/play')).resolves.toMatchObject({ status: 200 })
  expect(storedOrder('play', token)).toMatchObject({ status: 'review', creditedAt: now, failure: 'refunded' })
  await expect(retryOrder(config, userId, orderKey('play', token), 'owner')).rejects.toMatchObject({ status: 409 })
  expect(fulfill).toHaveBeenCalledTimes(1)
})

it('admits one of two simultaneous Premium checkout requests across providers', async () => {
  const raw = JSON.stringify({ id: items.premium.id, requestId })
  const outcomes = await Promise.all([dispatch('checkout', { raw }), dispatch('reserve', { raw })])
  expect(outcomes.map(result => result.status).sort()).toEqual([200, 409])
})

it('releases a linked pending Play reservation only when Play confirms cancellation', async () => {
  const raw = JSON.stringify({ id: items.premium.id, requestId })
  await dispatch('reserve', { raw })
  vi.mocked(verifyPlay).mockResolvedValue(null)
  await dispatch('play', { raw: JSON.stringify({ token, id: items.premium.id, requestId }) })
  await dispatch('cancel', { raw })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 409 })

  vi.mocked(verifyPlayNotification).mockResolvedValue({
    provider: 'play', reason: 'canceled', eventId: 'cancelled', reference: token, occurredAt: now,
  })
  await expect(dispatch('notifications/play')).resolves.toMatchObject({ status: 200 })
  expect(storedOrder('play', token)).toMatchObject({ status: 'cancelled' })
  expect(fulfill).not.toHaveBeenCalled()
  await expect(dispatch('checkout', { raw: JSON.stringify({
    id: items.premium.id, requestId: 'b9333e55-ba3b-4948-90b5-0b46768f15e3',
  }) })).resolves.toMatchObject({ status: 200 })
})

function ownerStripeTestMode() {
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
  vi.stubEnv('STRIPE_OWNER_TEST_PRICE_ID', items.trial.stripePriceId)
}

it('blocks a registered non-owner during Stripe testing even if the request claims owner identity', async () => {
  ownerStripeTestMode()
  vi.mocked(isRehearsalOwner).mockResolvedValue(false)
  for (const provider of ['stripe', 'play'])
    await expect(dispatch('catalog', { provider })).resolves.toMatchObject({ status: 200, jsonBody: { offers: [] } })
  const raw = JSON.stringify({ id: items.trial.id, requestId, token, userId: 'owner' })
  for (const route of ['checkout', 'play', 'reserve', 'cancel'])
    await expect(dispatch(route, { raw })).resolves.toMatchObject({ status: 403 })
  expect(isRehearsalOwner).toHaveBeenCalledWith(config, { userId, kind: 'registered' })
  expect(ledger.size).toBe(1)
  expect(billableProgress).not.toHaveBeenCalled()
  expect(createCheckout).not.toHaveBeenCalled()
  expect(verifyPlay).not.toHaveBeenCalled()
  expect(fulfill).not.toHaveBeenCalled()
})

it('fails closed without the configured owner and accepts only the authenticated owner in Stripe test mode', async () => {
  ownerStripeTestMode()
  const actual = await vi.importActual<typeof import('../src/progression/rehearsalOwner.js')>('../src/progression/rehearsalOwner.js')
  vi.mocked(isRehearsalOwner).mockImplementation(actual.isRehearsalOwner)
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '')
  await expect(dispatch('catalog', { provider: 'stripe' })).resolves.toMatchObject({ status: 200, jsonBody: { offers: [] } })
  const raw = JSON.stringify({ id: items.trial.id, requestId })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 403 })
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '234')
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 403 })
  expect(createCheckout).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', userId)
  const coins = { id: items.trial.id, kind: 'coins', coins: items.trial.coins }
  await expect(dispatch('catalog', { provider: 'stripe' })).resolves.toMatchObject({ status: 200, jsonBody: { offers: [coins] } })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 200, jsonBody: { url: checkoutUrl } })
  expect(createCheckout).toHaveBeenCalledExactlyOnceWith({ ...stripeConfig, secretKey: 'sk_test_fixture', testMode: true }, {
    userId, packId: items.trial.id, priceId: items.trial.stripePriceId, requestId,
  })
  vi.mocked(sessionPrincipal).mockResolvedValue({ userId: `guest_${'a'.repeat(32)}`, kind: 'guest' })
  await expect(dispatch('catalog', { provider: 'stripe' })).resolves.toMatchObject({ status: 403 })
  await expect(dispatch('checkout', { raw })).resolves.toMatchObject({ status: 403 })
  expect(createCheckout).toHaveBeenCalledOnce()
})

it('only permits Stripe test checkout during the owner trial even with valid Play credentials', async () => {
  ownerStripeTestMode()
  vi.mocked(isRehearsalOwner).mockResolvedValue(true)
  await expect(dispatch('catalog', { provider: 'play' })).resolves.toMatchObject({ status: 200, jsonBody: { offers: [] } })
  const raw = JSON.stringify({ id: items.premium.id, requestId, token })
  for (const route of ['play', 'reserve', 'cancel', 'notifications/play'])
    await expect(dispatch(route, { raw })).resolves.toMatchObject({ status: 503 })
  expect(verifyPlay).not.toHaveBeenCalled()
  expect(verifyPlayNotification).not.toHaveBeenCalled()
  expect(acknowledgePlay).not.toHaveBeenCalled()
  expect(consumePlay).not.toHaveBeenCalled()
})

it('fails closed with a live Stripe key during the owner trial', async () => {
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  vi.mocked(isRehearsalOwner).mockResolvedValue(true)
  await expect(dispatch('catalog', { provider: 'stripe' })).resolves.toMatchObject({ status: 200, jsonBody: { offers: [] } })
  await expect(dispatch('checkout', { raw: JSON.stringify({ id: items.trial.id, requestId }) })).resolves.toMatchObject({ status: 503 })
  expect(createCheckout).not.toHaveBeenCalled()
})

it('rejects an owner-trial Stripe webhook naming a non-owner without applying any grant', async () => {
  ownerStripeTestMode()
  vi.mocked(isRehearsalOwner).mockResolvedValue(false)
  const trialNotice = { ...stripeNotice, packId: items.trial.id }
  vi.mocked(readStripeCheckoutNotice).mockReturnValue(trialNotice)
  vi.mocked(inspectStripeCheckout).mockResolvedValue({ ...stripeVerified, packId: items.trial.id, priceId: items.trial.stripePriceId })
  await expect(dispatch('webhook', { raw: '{}' })).resolves.toMatchObject({ status: 403 })
  expect(sessionPrincipal).not.toHaveBeenCalled()
  expect(inspectStripeCheckout).not.toHaveBeenCalled()
  expect(fulfill).not.toHaveBeenCalled()
  expect(storedOrder('stripe', sessionId)).toBeUndefined()
})

it('allows the configured owner trial Stripe webhook through verified provider delivery', async () => {
  ownerStripeTestMode()
  vi.mocked(isRehearsalOwner).mockResolvedValue(true)
  const trialNotice = { ...stripeNotice, packId: items.trial.id }
  vi.mocked(readStripeCheckoutNotice).mockReturnValue(trialNotice)
  vi.mocked(inspectStripeCheckout).mockResolvedValue({ ...stripeVerified, packId: items.trial.id, priceId: items.trial.stripePriceId })
  await expect(dispatch('webhook', { raw: '{}' })).resolves.toMatchObject({ status: 200, jsonBody: { received: true } })
  expect(sessionPrincipal).not.toHaveBeenCalled()
  expect(inspectStripeCheckout).toHaveBeenCalledWith(
    { ...stripeConfig, secretKey: 'sk_test_fixture', testMode: true },
    expect.objectContaining({ sessionId, userId }),
    trialNotice,
  )
  expect(fulfill).toHaveBeenCalledOnce()
  expect(storedOrder('stripe', sessionId)).toMatchObject({ status: 'delivered', creditedAt: now })
})
