import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  acknowledgePlay, CanceledPlayPurchase, consumePlay, InvalidPlayPurchase, playAccountId, readPlayOrderAmount, verifyPlay,
} from '../src/billing/play.js'

const { getAccessToken } = vi.hoisted(() => ({ getAccessToken: vi.fn() }))

vi.mock('google-auth-library', () => ({
  JWT: class {
    readonly email: string
    readonly key: string
    readonly getAccessToken = getAccessToken

    constructor(options: { email: string; key: string }) {
      this.email = options.email
      this.key = options.key
    }
  },
}))

const fetchPlay = vi.fn<typeof fetch>()
const config = { clientEmail: 'play@example.test', privateKey: 'test-key' }
const userId = 'trackforge-player'
const productId = 'trackforge_coins_small'
const token = 'test/token+?'
const purchaseCompletionTime = '2026-12-27T08:00:00Z'
const purchasesUrl = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/io.trackforge.app/purchases'

function purchase(overrides: Record<string, unknown> = {}) {
  return {
    obfuscatedExternalAccountId: playAccountId(userId),
    productLineItem: [{ productId, productOfferDetails: { consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED' } }],
    purchaseStateContext: { purchaseState: 'PURCHASED' },
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    purchaseCompletionTime,
    ...overrides,
  }
}

beforeEach(() => {
  getAccessToken.mockReset().mockResolvedValue({ token: 'test-access-token' })
  fetchPlay.mockReset()
  vi.stubGlobal('fetch', fetchPlay)
})

afterEach(() => vi.unstubAllGlobals())

it('derives a stable 64-character account binding without exposing the player ID', () => {
  const accountId = playAccountId(userId)
  expect(accountId).toMatch(/^[a-f0-9]{64}$/)
  expect(playAccountId(userId)).toBe(accountId)
  expect(playAccountId('another-player')).not.toBe(accountId)
  expect(accountId).not.toContain(userId)
})

it('verifies a single purchased line with an omitted quantity through the app-scoped provider endpoint', async () => {
  fetchPlay.mockResolvedValueOnce(Response.json(purchase()))

  await expect(verifyPlay(config, token, userId)).resolves.toEqual({
    productId,
    consumed: false,
    acknowledged: false,
    completedAt: Date.parse(purchaseCompletionTime),
  })
  expect(fetchPlay).toHaveBeenCalledExactlyOnceWith(`${purchasesUrl}/productsv2/tokens/test%2Ftoken%2B%3F`,
    expect.objectContaining({ method: 'GET', headers: new Headers({ Authorization: 'Bearer test-access-token' }) }))
})

it('preserves the consumption and acknowledgement state on a previously completed purchase', async () => {
  fetchPlay.mockResolvedValueOnce(Response.json(purchase({
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    productLineItem: [{ productId, productOfferDetails: { quantity: 1, consumptionState: 'CONSUMPTION_STATE_CONSUMED' } }],
  })))

  await expect(verifyPlay(config, token, userId)).resolves.toMatchObject({ consumed: true, acknowledged: true })
})

it('returns a pending result for a matching account before completion fields are present', async () => {
  fetchPlay.mockResolvedValueOnce(Response.json({
    obfuscatedExternalAccountId: playAccountId(userId),
    purchaseStateContext: { purchaseState: 'PENDING' },
  }))

  await expect(verifyPlay(config, token, userId)).resolves.toBeNull()
})

it('distinguishes a canceled purchase after checking its player binding', async () => {
  const canceled = purchase({ purchaseStateContext: { purchaseState: 'CANCELLED' } })
  fetchPlay.mockResolvedValueOnce(Response.json(canceled)).mockResolvedValueOnce(Response.json(canceled))

  await expect(verifyPlay(config, token, userId)).rejects.toBeInstanceOf(CanceledPlayPurchase)
  await expect(verifyPlay(config, token, 'another-player')).rejects.not.toBeInstanceOf(CanceledPlayPurchase)
})

it('uses Play test purchases only in the isolated test mode and preserves the order ID', async () => {
  const orderId = 'GPA.1234-5678-9123-12345'
  fetchPlay.mockResolvedValueOnce(Response.json(purchase({ testPurchaseContext: { fopType: 'TEST' }, orderId })))
    .mockResolvedValueOnce(Response.json(purchase({ orderId })))

  const isolated = { ...config, testMode: true }
  await expect(verifyPlay(isolated, token, userId)).resolves.toMatchObject({ orderId })
  await expect(verifyPlay(isolated, token, userId)).rejects.toBeInstanceOf(InvalidPlayPurchase)
})

it.each([
  ['a different account', { obfuscatedExternalAccountId: playAccountId('another-player') }],
  ['a missing account', { obfuscatedExternalAccountId: undefined }],
  ['a pending purchase belonging to a different account', {
    obfuscatedExternalAccountId: playAccountId('another-player'), purchaseStateContext: { purchaseState: 'PENDING' },
  }],
  ['a canceled purchase', { purchaseStateContext: { purchaseState: 'CANCELLED' } }],
  ['a Play test purchase', { testPurchaseContext: { fopType: 'TEST' } }],
  ['multiple lines of the same product', { productLineItem: [{ productId }, { productId }] }],
  ['multi-quantity checkout', { productLineItem: [{
    productId, productOfferDetails: { quantity: 2, consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED' },
  }] }],
  ['an already refunded purchase', { productLineItem: [{
    productId, productOfferDetails: { refundableQuantity: 0, consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED' },
  }] }],
  ['an unknown consumption state', { productLineItem: [{
    productId, productOfferDetails: { consumptionState: 'CONSUMPTION_STATE_UNSPECIFIED' },
  }] }],
  ['a purchase without a valid completion time', { purchaseCompletionTime: 'unknown' }],
])('rejects %s', async (_description, overrides) => {
  fetchPlay.mockResolvedValueOnce(Response.json(purchase(overrides)))

  await expect(verifyPlay(config, token, userId)).rejects.toBeInstanceOf(InvalidPlayPurchase)
})

it.each([400, 404, 410])('treats a rejected or missing lookup (HTTP %s) as an invalid purchase', async (status) => {
  fetchPlay.mockResolvedValueOnce(new Response(null, { status }))

  await expect(verifyPlay(config, token, userId)).rejects.toBeInstanceOf(InvalidPlayPurchase)
})

it('reports a provider outage without exposing the purchase token or upstream response', async () => {
  fetchPlay.mockResolvedValueOnce(new Response(`Upstream details about ${token}`, { status: 503 }))

  await expect(verifyPlay(config, token, userId)).rejects.toThrow('Google Play purchase lookup failed (HTTP 503).')
})

it('reports authentication failure without exposing credential details', async () => {
  getAccessToken.mockRejectedValueOnce(new Error(config.privateKey))

  await expect(verifyPlay(config, token, userId)).rejects.toThrow('Could not contact Google Play.')
  expect(fetchPlay).not.toHaveBeenCalled()
})

it('posts a consumption with an empty body and separately acknowledges a non-consumable product', async () => {
  fetchPlay.mockResolvedValueOnce(new Response(null, { status: 204 }))
  fetchPlay.mockResolvedValueOnce(new Response(null, { status: 204 }))

  await expect(consumePlay(config, token, productId)).resolves.toBeUndefined()
  await expect(acknowledgePlay(config, token, 'season_premium')).resolves.toBeUndefined()

  expect(fetchPlay).toHaveBeenNthCalledWith(1, `${purchasesUrl}/products/${productId}/tokens/test%2Ftoken%2B%3F:consume`,
    expect.objectContaining({ method: 'POST' }))
  expect(fetchPlay.mock.calls[0]?.[1]?.body).toBeUndefined()
  expect(fetchPlay).toHaveBeenNthCalledWith(2, `${purchasesUrl}/products/season_premium/tokens/test%2Ftoken%2B%3F:acknowledge`,
    expect.objectContaining({ method: 'POST', body: '{}' }))
})

it('surfaces a consumption conflict for the caller to reconcile with a fresh purchase lookup', async () => {
  fetchPlay.mockResolvedValueOnce(new Response(null, { status: 409 }))

  await expect(consumePlay(config, token, productId)).rejects.toThrow('Google Play purchase consume failed (HTTP 409).')
})

it.each([
  [{ currencyCode: 'JPY', units: '120' }, { currency: 'jpy', amountMinor: 120 }],
  [{ currencyCode: 'KWD', units: '1', nanos: 234_000_000 }, { currency: 'kwd', amountMinor: 1234 }],
  [{ currencyCode: 'USD' }, { currency: 'usd', amountMinor: 0 }],
  [{ currencyCode: 'USD', nanos: 1_000_000 }, undefined],
])('reports the exact minor units Google charged, when representable', async (total, money) => {
  const orderId = 'GPA.1234-5678-9123-12345'
  fetchPlay.mockResolvedValueOnce(Response.json({ orderId, purchaseToken: token, state: 'PROCESSED', total }))
  await expect(readPlayOrderAmount(config, token, orderId)).resolves.toEqual(money)
})

it('omits the Play amount when the order cannot be accessed or does not match the token', async () => {
  const orderId = 'GPA.1234-5678-9123-12345'
  fetchPlay.mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json({
    orderId, purchaseToken: 'different-token', state: 'PROCESSED', total: { currencyCode: 'USD', units: '99' },
  }))
  await expect(readPlayOrderAmount(config, token, orderId)).resolves.toBeUndefined()
  await expect(readPlayOrderAmount(config, token, orderId)).resolves.toBeUndefined()
})
