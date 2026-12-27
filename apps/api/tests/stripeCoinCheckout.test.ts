import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createCheckout,
  inspectStripeCheckout,
  InvalidStripeEvent,
  readStripeCheckoutNotice,
  ReversedStripePayment,
  type StripeConfig,
  verifyCheckout,
} from '../src/billing/stripe.js'
import { verifyStripeReview } from '../src/billing/stripeNotifications.js'

const config: StripeConfig = {
  secretKey: 'sk_test_stripe',
  webhookSecret: 'whsec_stripe',
  successUrl: 'https://game.example/shop?payment=success',
  cancelUrl: 'https://game.example/shop?payment=cancel',
  testMode: true,
}

const checkoutInput = {
  userId: 'player-1', packId: 'coins-small', priceId: 'price_small', requestId: 'request-1', expiresAt: 1_774_001_860,
}
const metadata = {
  game: 'wheeligans', purchaseType: 'game_product', userId: checkoutInput.userId, packId: checkoutInput.packId,
  requestId: checkoutInput.requestId,
}
const amount = 500
const currency = 'usd'
const paymentIntentId = 'pi_pack'
const session = {
  id: 'cs_test_pack',
  client_reference_id: checkoutInput.userId,
  metadata,
  mode: 'payment',
  status: 'complete',
  payment_status: 'paid',
  livemode: false,
  created: 1_774_000_000,
  amount_total: amount,
  currency,
  payment_intent: paymentIntentId,
}
const charge = {
  id: 'ch_pack', payment_intent: paymentIntentId, amount_captured: amount, currency, status: 'succeeded', paid: true,
  livemode: false, disputed: false, refunded: false, amount_refunded: 0,
}
const paymentIntent = {
  id: paymentIntentId, status: 'succeeded', amount, amount_received: amount, currency, livemode: false, latest_charge: charge,
}
const item = { price: { id: checkoutInput.priceId, type: 'one_time', unit_amount: amount, currency }, quantity: 1,
  amount_total: amount, currency }
const paidSession = { ...session, payment_intent: paymentIntent, line_items: { data: [item], has_more: false } }
const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_pack'
const checkoutResponse = { id: session.id, livemode: false, url: checkoutUrl, expires_at: checkoutInput.expiresAt }
const fetchStripe = vi.fn<typeof fetch>()

function webhook(object: unknown = session, type = 'checkout.session.completed', livemode = false): string {
  return JSON.stringify({ id: 'evt_1', type, livemode, created: session.created, data: { object } }, null, 2)
}

function sign(raw: string, offsetSeconds = 0, secret = config.webhookSecret): string {
  const timestamp = Math.floor(Date.now() / 1000) + offsetSeconds
  const signature = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')
  return `t=${timestamp},v1=${signature}`
}

beforeEach(() => {
  fetchStripe.mockReset()
  vi.stubGlobal('fetch', fetchStripe)
})

afterEach(() => vi.unstubAllGlobals())

describe('Stripe Checkout', () => {
  it('creates one hosted item using the server catalog price and player binding', async () => {
    fetchStripe.mockResolvedValue(Response.json(checkoutResponse))
    await expect(createCheckout(config, checkoutInput)).resolves.toEqual({
      sessionId: session.id, url: checkoutUrl, expiresAt: checkoutInput.expiresAt,
    })

    const request = new Request(...(fetchStripe.mock.calls[0] ?? []))
    expect(request.url).toBe('https://api.stripe.com/v1/checkout/sessions')
    expect(request.method).toBe('POST')
    expect(request.headers.get('Authorization')).toBe(`Bearer ${config.secretKey}`)
    expect(request.headers.get('Content-Type')).toContain('application/x-www-form-urlencoded')
    expect(Object.fromEntries(await request.formData())).toEqual({
      mode: 'payment',
      success_url: config.successUrl,
      cancel_url: config.cancelUrl,
      expires_at: String(checkoutInput.expiresAt),
      'adaptive_pricing[enabled]': 'false',
      'line_items[0][price]': checkoutInput.priceId,
      'line_items[0][quantity]': '1',
      client_reference_id: checkoutInput.userId,
      'metadata[game]': metadata.game,
      'metadata[purchaseType]': metadata.purchaseType,
      'metadata[packId]': checkoutInput.packId,
      'metadata[userId]': checkoutInput.userId,
      'metadata[requestId]': checkoutInput.requestId,
    })
  })

  it('scopes checkout retries by player and request', async () => {
    fetchStripe.mockImplementation(async () => Response.json(checkoutResponse))
    await createCheckout(config, checkoutInput)
    await createCheckout(config, checkoutInput)
    await createCheckout(config, { ...checkoutInput, userId: 'player-2' })
    await createCheckout(config, { ...checkoutInput, requestId: 'request-2' })
    const [first, retry, otherPlayer, otherRequest] = fetchStripe.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('Idempotency-Key'))
    expect(first).toMatch(/^wheeligans-checkout-[a-f0-9]{64}$/)
    expect(retry).toBe(first)
    expect(otherPlayer).not.toBe(first)
    expect(otherRequest).not.toBe(first)
  })

  it.each([undefined, 'http://example.com', 'https://user@example.com', '//example.com'])(
    'rejects an invalid redirect from Stripe: %s', async url => {
      fetchStripe.mockResolvedValue(Response.json({ url }))
      await expect(createCheckout(config, checkoutInput)).rejects.toThrow('HTTPS checkout URL')
    },
  )
})

describe('Stripe checkout webhooks', () => {
  it.each(['checkout.session.completed', 'checkout.session.async_payment_succeeded'])(
    'verifies and retrieves a paid one-time checkout for %s', async type => {
      fetchStripe.mockResolvedValue(Response.json(paidSession))
      const raw = webhook(session, type)
      await expect(verifyCheckout(config, raw, `${sign(raw)},v1=invalid`)).resolves.toEqual({
        userId: checkoutInput.userId,
        packId: checkoutInput.packId,
        sessionId: session.id,
        priceId: checkoutInput.priceId,
        requestId: checkoutInput.requestId,
        created: session.created,
        amount,
        amountMinor: amount,
        currency,
        paymentIntentId,
      })
      const request = new Request(...(fetchStripe.mock.calls[0] ?? []))
      const url = new URL(request.url)
      expect(url.pathname).toBe(`/v1/checkout/sessions/${session.id}`)
      expect(url.searchParams.getAll('expand[]')).toEqual(['line_items', 'payment_intent.latest_charge'])
      expect(request.method).toBe('GET')
      expect(request.headers.get('Authorization')).toBe(`Bearer ${config.secretKey}`)
      expect(fetchStripe).toHaveBeenCalledTimes(1)
    },
  )

  it.each([
    webhook(session, 'payment_intent.succeeded'),
    webhook({ ...session, metadata: { ...metadata, game: 'calcul8' } }),
    webhook({ ...session, payment_status: 'unpaid' }),
    webhook({ ...session, payment_status: 'no_payment_required' }),
  ])('ignores unrelated and unpaid events', async raw => {
    await expect(verifyCheckout(config, raw, sign(raw))).resolves.toBeNull()
    expect(fetchStripe).not.toHaveBeenCalled()
  })

  it.each([
    ['changed raw body', (raw: string) => verifyCheckout(config, `${raw} `, sign(raw))],
    ['wrong secret', (raw: string) => verifyCheckout(config, raw, sign(raw, 0, 'whsec_other'))],
    ['stale timestamp', (raw: string) => verifyCheckout(config, raw, sign(raw, -301))],
    ['future timestamp', (raw: string) => verifyCheckout(config, raw, sign(raw, 301))],
    ['invalid hex suffix', (raw: string) => verifyCheckout(config, raw, `${sign(raw)}z`)],
  ])('rejects a signature with %s', async (_name, verify) => {
    await expect(verify(webhook())).rejects.toThrow(InvalidStripeEvent)
    expect(fetchStripe).not.toHaveBeenCalled()
  })

  it.each(['{', 'null', webhook({ ...session, client_reference_id: 'other-player' })])(
    'rejects invalid signed checkout payloads', async raw => {
      await expect(verifyCheckout(config, raw, sign(raw))).rejects.toThrow(InvalidStripeEvent)
      expect(fetchStripe).not.toHaveBeenCalled()
    },
  )

  it('rejects test-mode sessions even when a live endpoint signed the event', async () => {
    fetchStripe.mockResolvedValue(Response.json(paidSession))
    const raw = webhook({ ...session, livemode: true }, 'checkout.session.completed', true)
    await expect(verifyCheckout({ ...config, testMode: false, secretKey: 'sk_live_stripe' }, raw, sign(raw)))
      .rejects.toThrow(InvalidStripeEvent)
    expect(fetchStripe).toHaveBeenCalledTimes(1)
  })

  it.each([
    { ...paidSession, id: 'cs_test_other' },
    { ...paidSession, metadata: { ...metadata, packId: 'coins-large' } },
    { ...paidSession, line_items: { data: [item], has_more: true } },
    { ...paidSession, line_items: { data: [item, item], has_more: false } },
    { ...paidSession, line_items: { data: [{ ...item, quantity: 2 }], has_more: false } },
  ])('rejects a session with a different binding or an invalid purchase quantity', async payload => {
    fetchStripe.mockResolvedValue(Response.json(payload))
    const raw = webhook()
    await expect(verifyCheckout(config, raw, sign(raw))).rejects.toThrow(InvalidStripeEvent)
  })

  it('uses the price from the retrieved session instead of the webhook', async () => {
    fetchStripe.mockResolvedValue(Response.json(paidSession))
    const raw = webhook({ ...session, line_items: { data: [{ ...item, price: { id: 'price_other' } }] } })
    await expect(verifyCheckout(config, raw, sign(raw))).resolves.toMatchObject({ priceId: checkoutInput.priceId })
  })

  it('does not verify payment while Stripe reports the session as unpaid', async () => {
    fetchStripe.mockResolvedValue(Response.json({ ...paidSession, payment_status: 'unpaid' }))
    const raw = webhook()
    await expect(verifyCheckout(config, raw, sign(raw))).rejects.toThrow('has not confirmed')
  })

  it('propagates a retryable provider outage without classifying it as an invalid webhook', async () => {
    fetchStripe.mockResolvedValue(new Response('Stripe error with sensitive details', { status: 503 }))
    const raw = webhook()
    const verification = verifyCheckout(config, raw, sign(raw))
    await expect(verification).rejects.toThrow(/^Stripe request failed \(503\)\.$/)
    await expect(verification).rejects.not.toThrow(InvalidStripeEvent)
  })
})

describe('Stripe financial and delivery status checks', () => {
  it.each([
    ['different amount', { amount_total: amount + 1 }],
    ['different currency', { currency: 'eur' }],
    ['different intent', { payment_intent: 'pi_different' }],
  ])('rejects a signed checkout containing a %s from the retrieved session', async (_name, override) => {
    fetchStripe.mockResolvedValue(Response.json(paidSession))
    const raw = webhook({ ...session, ...override })
    await expect(verifyCheckout(config, raw, sign(raw))).rejects.toThrow('does not match the signed event')
  })

  it.each([
    ['discounted line item', { line_items: { data: [{ ...item, amount_total: amount - 1 }], has_more: false } }],
    ['unsettled payment', { payment_intent: { ...paymentIntent, status: 'processing' } }],
    ['partial payment', { payment_intent: { ...paymentIntent, amount_received: amount - 1 } }],
    ['different charge', { payment_intent: { ...paymentIntent, latest_charge: { ...charge, payment_intent: 'pi_other' } } }],
  ])('rejects fulfillment for a %s', async (_name, override) => {
    fetchStripe.mockResolvedValue(Response.json({ ...paidSession, ...override }))
    const raw = webhook()
    await expect(verifyCheckout(config, raw, sign(raw))).rejects.toBeInstanceOf(InvalidStripeEvent)
  })

  it.each([
    ['refunded', { amount_refunded: 1 }],
    ['disputed', { disputed: true }],
  ])('classifies a %s charge for manual review before delivery', async (reason, override) => {
    const latestCharge = { ...charge, ...override }
    fetchStripe.mockResolvedValue(Response.json({ ...paidSession, payment_intent: { ...paymentIntent, latest_charge: latestCharge } }))
    const raw = webhook()
    const result = verifyCheckout(config, raw, sign(raw))
    await expect(result).rejects.toBeInstanceOf(ReversedStripePayment)
    await expect(result).rejects.toMatchObject({ reason })
  })

  it('normalizes Stripe padded ISK charge totals to ISO minor units', async () => {
    const isk = { ...session, currency: 'isk' }
    const iskIntent = { ...paymentIntent, currency: 'isk', latest_charge: { ...charge, currency: 'isk' } }
    const iskItem = { ...item, currency: 'isk', price: { ...item.price, currency: 'isk' } }
    fetchStripe.mockResolvedValue(Response.json({ ...isk, payment_intent: iskIntent, line_items: { data: [iskItem], has_more: false } }))
    const raw = webhook(isk)
    await expect(verifyCheckout(config, raw, sign(raw))).resolves.toMatchObject({ amount, amountMinor: 5, currency: 'isk' })
  })

  it('distinguishes a completed delayed payment from a confirmed async cancellation', async () => {
    const raw = webhook({ ...session, payment_status: 'unpaid' }, 'checkout.session.async_payment_failed')
    const notice = readStripeCheckoutNotice(config, raw, sign(raw))
    expect(notice).toMatchObject({ kind: 'async_failed', requestId: checkoutInput.requestId })
    if (!notice) throw new Error('Expected an async failure notice')
    fetchStripe.mockResolvedValueOnce(Response.json({ ...session, payment_status: 'unpaid', payment_intent: { status: 'processing' } }))
    fetchStripe.mockResolvedValueOnce(Response.json({ ...session, payment_status: 'unpaid', payment_intent: { status: 'requires_payment_method' } }))
    await expect(inspectStripeCheckout(config, notice, notice)).resolves.toEqual({ status: 'pending', completed: true })
    await expect(inspectStripeCheckout(config, notice, notice)).resolves.toEqual({ status: 'cancelled' })
  })

  it('only includes a hosted resume URL while a bound checkout is open and unexpired', async () => {
    const openSession = { ...paidSession, status: 'open', payment_status: 'unpaid', url: checkoutUrl }
    const nowSeconds = Math.floor(Date.now() / 1000)
    fetchStripe.mockResolvedValueOnce(Response.json({ ...openSession, expires_at: nowSeconds + 60 }))
      .mockResolvedValueOnce(Response.json({ ...openSession, expires_at: nowSeconds - 60 }))
      .mockResolvedValueOnce(Response.json({ ...openSession, url: 'http://checkout.stripe.com', expires_at: nowSeconds + 60 }))
    const binding = { sessionId: session.id, userId: checkoutInput.userId, packId: checkoutInput.packId }
    await expect(inspectStripeCheckout(config, binding)).resolves.toEqual({
      status: 'pending', openUrl: checkoutUrl, openPriceId: checkoutInput.priceId,
    })
    await expect(inspectStripeCheckout(config, binding)).resolves.toEqual({ status: 'pending' })
    await expect(inspectStripeCheckout(config, binding)).resolves.toEqual({ status: 'pending' })
  })
})

describe('Stripe adverse payment notices', () => {
  it.each([
    ['charge.refunded', 'refunded'],
    ['charge.dispute.created', 'disputed'],
  ])('matches %s to the relevant game purchase through the authoritative PaymentIntent lookup', async (type, reason) => {
    fetchStripe.mockResolvedValue(Response.json({ data: [session], has_more: false }))
    const raw = webhook({ payment_intent: paymentIntentId, livemode: false }, type)
    await expect(verifyStripeReview(config, raw, sign(raw))).resolves.toEqual({
      provider: 'stripe', reason, eventId: 'evt_1', reference: session.id, userId: checkoutInput.userId,
      packId: checkoutInput.packId, paymentIntentId, occurredAt: session.created * 1000,
    })
    const request = new Request(...(fetchStripe.mock.calls[0] ?? []))
    expect(new URL(request.url).searchParams.get('payment_intent')).toBe(paymentIntentId)
  })

  it('does not assign a non-game refund or unauthenticated dispute to a player', async () => {
    fetchStripe.mockResolvedValue(Response.json({ data: [{ ...session, metadata: {} }], has_more: false }))
    const raw = webhook({ payment_intent: paymentIntentId, livemode: false }, 'charge.refunded')
    await expect(verifyStripeReview(config, raw, 'invalid')).rejects.toBeInstanceOf(InvalidStripeEvent)
    expect(fetchStripe).not.toHaveBeenCalled()
    await expect(verifyStripeReview(config, raw, sign(raw))).resolves.toBeNull()
  })
})
