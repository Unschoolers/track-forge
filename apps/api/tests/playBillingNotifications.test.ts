import { generateKeyPairSync, sign } from 'node:crypto'
import { JWT, OAuth2Client } from 'google-auth-library'
import { CertificateFormat } from 'google-auth-library/build/src/auth/oauth2client.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { playAccountId } from '../src/billing/play.js'
import { InvalidPlayNotification, verifyPlayNotification } from '../src/billing/playNotifications.js'

const config = {
  clientEmail: 'publisher@example.test',
  privateKey: 'publisher-test-key',
  audience: 'https://api.example.test/api/trackforge/billing/notifications/play',
  pushEmail: 'pubsub@project.iam.gserviceaccount.com',
}
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const certificate = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
const fetchPublisher = vi.fn<typeof fetch>()
const reference = 'play-token/123'
const accountId = playAccountId('player-1')
const productId = 'coins_small'
const orderId = 'GPA.1234-5678-9123-12345'
const occurredAt = 1_774_000_000_000

function bearer(claims: Record<string, unknown> = {}) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const headers = encode({ kid: 'test', alg: 'RS256' })
  const body = encode({
    aud: config.audience, iss: 'https://accounts.google.com', sub: '10000001', iat: now, exp: now + 3600,
    email: config.pushEmail, email_verified: true, ...claims,
  })
  const signature = sign('RSA-SHA256', Buffer.from(`${headers}.${body}`), keys.privateKey).toString('base64url')
  return `Bearer ${headers}.${body}.${signature}`
}

function pubsub(payload: Record<string, unknown>) {
  const data = Buffer.from(JSON.stringify({
    version: '1.0', packageName: 'io.trackforge.app', eventTimeMillis: String(occurredAt), ...payload,
  })).toString('base64')
  return JSON.stringify({ message: { data, messageId: '12345678' } })
}

function playNotice(notificationType: number, overrides: Record<string, unknown> = {}) {
  return pubsub({ oneTimeProductNotification: { notificationType, sku: productId, purchaseToken: reference }, ...overrides })
}

function publisherPurchase(state: 'PURCHASED' | 'CANCELLED', overrides: Record<string, unknown> = {}) {
  return Response.json({
    obfuscatedExternalAccountId: accountId,
    purchaseStateContext: { purchaseState: state },
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    purchaseCompletionTime: '2026-02-20T08:00:00Z',
    productLineItem: [{ productId, productOfferDetails: { quantity: 1, consumptionState: 'CONSUMPTION_STATE_CONSUMED' } }],
    orderId,
    ...overrides,
  })
}

beforeEach(() => {
  fetchPublisher.mockReset()
  vi.stubGlobal('fetch', fetchPublisher)
  vi.spyOn(OAuth2Client.prototype, 'getFederatedSignonCertsAsync')
    .mockResolvedValue({ certs: { test: certificate }, format: CertificateFormat.PEM })
  vi.spyOn(JWT.prototype, 'getAccessToken').mockResolvedValue({ token: 'publisher-access-token' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  { aud: 'other-endpoint' },
  { email: 'other-push@project.iam.gserviceaccount.com' },
  { email_verified: false },
  { iss: 'https://other.example.test' },
  { exp: 1 },
])('rejects signed pushes with unexpected Google claims %j before querying Publisher', async claims => {
  await expect(verifyPlayNotification(config, playNotice(1), bearer(claims))).rejects.toMatchObject({ reason: 'authentication' })
  expect(fetchPublisher).not.toHaveBeenCalled()
})

it('rejects a changed OAuth signature and keeps credential values out of the error', async () => {
  const [headers, body] = bearer().split('.')
  const token = `${headers}.${body}.invalid-signature`
  await expect(verifyPlayNotification(config, playNotice(1), token)).rejects.toThrow(/^Invalid Google Play notification\.$/)
  expect(fetchPublisher).not.toHaveBeenCalled()
})

it('does not query Publisher for a valid push from a different package or a Play console test notification', async () => {
  await expect(verifyPlayNotification(config, playNotice(1, { packageName: 'io.other.app' }), bearer()))
    .rejects.toBeInstanceOf(InvalidPlayNotification)
  await expect(verifyPlayNotification(config, pubsub({ testNotification: { version: '1.0' } }), bearer())).resolves.toBeNull()
  expect(fetchPublisher).not.toHaveBeenCalled()
})

it('accepts a paid RTDN only with matching authoritative product and opaque account identity', async () => {
  fetchPublisher.mockResolvedValueOnce(publisherPurchase('PURCHASED'))
  await expect(verifyPlayNotification(config, playNotice(1), bearer())).resolves.toEqual({
    provider: 'play', reason: 'purchased', eventId: '12345678', reference, occurredAt, orderId, accountId, productId,
  })
  expect(fetchPublisher).toHaveBeenCalledExactlyOnceWith(
    'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/io.trackforge.app/purchases/productsv2/tokens/play-token%2F123',
    expect.objectContaining({ method: 'GET', headers: new Headers({ Authorization: 'Bearer publisher-access-token' }) }),
  )
})

it('requires Publisher to confirm cancellation, leaving unconfirmed events retryable', async () => {
  fetchPublisher.mockResolvedValueOnce(publisherPurchase('PURCHASED')).mockResolvedValueOnce(publisherPurchase('CANCELLED'))
  await expect(verifyPlayNotification(config, playNotice(2), bearer())).rejects.toThrow('not confirmed')
  await expect(verifyPlayNotification(config, playNotice(2), bearer())).resolves.toEqual({
    provider: 'play', reason: 'canceled', eventId: '12345678', reference, occurredAt, orderId, accountId, productId,
  })
})

it('rechecks a voided Play order and token, even when the purchase remains in the PURCHASED state', async () => {
  const raw = pubsub({ voidedPurchaseNotification: { productType: 2, refundType: 1, purchaseToken: reference, orderId } })
  const refundedOrder = { orderId, purchaseToken: reference, state: 'REFUNDED' }
  fetchPublisher.mockResolvedValueOnce(publisherPurchase('PURCHASED'))
    .mockResolvedValueOnce(Response.json({ ...refundedOrder, purchaseToken: 'another-purchase' }))
    .mockResolvedValueOnce(publisherPurchase('PURCHASED')).mockResolvedValueOnce(Response.json(refundedOrder))
  await expect(verifyPlayNotification(config, raw, bearer())).rejects.toBeInstanceOf(InvalidPlayNotification)
  await expect(verifyPlayNotification(config, raw, bearer())).resolves.toEqual({
    provider: 'play', reason: 'voided', eventId: '12345678', reference, occurredAt, orderId, accountId, productId,
  })
  expect(fetchPublisher.mock.calls[1]?.[0]).toBe(
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/io.trackforge.app/orders/${orderId}`,
  )
})

it('keeps Play test notifications isolated from live purchases', async () => {
  fetchPublisher.mockResolvedValueOnce(publisherPurchase('PURCHASED', { testPurchaseContext: { fopType: 'TEST' } }))
    .mockResolvedValueOnce(publisherPurchase('PURCHASED'))
  await expect(verifyPlayNotification(config, playNotice(1), bearer())).resolves.toBeNull()
  await expect(verifyPlayNotification({ ...config, testMode: true }, playNotice(1), bearer())).resolves.toBeNull()
})
