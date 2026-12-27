import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCheckout, InvalidStripeEvent, verifyCheckout, type StripeConfig } from '../src/billing/stripe.js'

const config: StripeConfig = {
  secretKey: 'sk_test_stripe',
  webhookSecret: 'whsec_stripe',
  successUrl: 'https://game.example/shop?payment=success',
  cancelUrl: 'https://game.example/shop?payment=cancel',
}

const checkoutInput = { userId: 'player-1', packId: 'coins-small', priceId: 'price_small', requestId: 'request-1' }
const metadata = { game: 'wheeligans', purchaseType: 'game_product', userId: checkoutInput.userId, packId: checkoutInput.packId }
const session = {
  id: 'cs_test_pack',
  client_reference_id: checkoutInput.userId,
  metadata,
  mode: 'payment',
  status: 'complete',
  payment_status: 'paid',
  livemode: false,
  created: 1_774_000_000,
}
const item = { price: { id: checkoutInput.priceId }, quantity: 1 }
const paidSession = { ...session, line_items: { data: [item], has_more: false } }
const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_pack'
const fetchStripe = vi.fn<typeof fetch>()

function webhook(object: unknown = session, type = 'checkout.session.completed', livemode = false): string {
  return JSON.stringify({ id: 'evt_1', type, livemode, data: { object } }, null, 2)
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
    fetchStripe.mockResolvedValue(Response.json({ url: checkoutUrl }))
    await expect(createCheckout(config, checkoutInput)).resolves.toBe(checkoutUrl)

    const request = new Request(...(fetchStripe.mock.calls[0] ?? []))
    expect(request.url).toBe('https://api.stripe.com/v1/checkout/sessions')
    expect(request.method).toBe('POST')
    expect(request.headers.get('Authorization')).toBe(`Bearer ${config.secretKey}`)
    expect(request.headers.get('Content-Type')).toContain('application/x-www-form-urlencoded')
    expect(Object.fromEntries(await request.formData())).toEqual({
      mode: 'payment',
      ui_mode: 'hosted',
      success_url: config.successUrl,
      cancel_url: config.cancelUrl,
      'line_items[0][price]': checkoutInput.priceId,
      'line_items[0][quantity]': '1',
      client_reference_id: checkoutInput.userId,
      'metadata[game]': metadata.game,
      'metadata[purchaseType]': metadata.purchaseType,
      'metadata[packId]': checkoutInput.packId,
      'metadata[userId]': checkoutInput.userId,
    })
  })

  it('scopes checkout retries by player and request', async () => {
    fetchStripe.mockImplementation(async () => Response.json({ url: checkoutUrl }))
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
        created: session.created,
      })
      const request = new Request(...(fetchStripe.mock.calls[0] ?? []))
      const url = new URL(request.url)
      expect(url.pathname).toBe(`/v1/checkout/sessions/${session.id}`)
      expect(url.searchParams.get('expand[]')).toBe('line_items')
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
    await expect(verifyCheckout({ ...config, secretKey: 'sk_live_stripe' }, raw, sign(raw)))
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
