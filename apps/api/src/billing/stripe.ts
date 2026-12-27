import { createHash } from 'node:crypto'
import { InvalidStripeEvent, stripeRecord, verifyStripeEvent } from './stripeWebhook.js'

export { InvalidStripeEvent } from './stripeWebhook.js'

const STRIPE_SESSIONS_URL = 'https://api.stripe.com/v1/checkout/sessions'
const STRIPE_REQUEST_TIMEOUT_MS = 10_000
const STRIPE_PRICE_ID = /^price_[A-Za-z0-9_]+$/
const STRIPE_SESSION_ID = /^cs_[A-Za-z0-9_]+$/
const GAME = 'wheeligans'
const PURCHASE_TYPE = 'game_product'
const CHECKOUT_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded'])

export interface StripeConfig {
  readonly secretKey: string
  readonly webhookSecret: string
  readonly successUrl: string
  readonly cancelUrl: string
}

interface CheckoutInput {
  readonly userId: string
  readonly packId: string
  readonly priceId: string
  readonly requestId: string
}

interface CheckoutBinding {
  readonly sessionId: string
  readonly userId: string
  readonly packId: string
}

interface VerifiedCheckout extends CheckoutBinding {
  readonly priceId: string
  readonly created: number
}

function requiredValue(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function checkoutIdempotencyKey({ userId, requestId }: CheckoutInput): string {
  const scope = createHash('sha256').update(JSON.stringify([userId, requestId])).digest('hex')
  return `${GAME}-checkout-${scope}`
}

async function requestStripe(secretKey: string, url: string, init: RequestInit = {}): Promise<unknown> {
  if (!requiredValue(secretKey)) throw new Error('Missing Stripe secret key.')
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${secretKey.trim()}`)
  const response = await fetch(url, {
    ...init,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Stripe request failed (${response.status}).`)
  return response.json()
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && url.username === '' && url.password === ''
}

export async function createCheckout(config: StripeConfig, input: CheckoutInput): Promise<string> {
  const { userId, packId, priceId, requestId } = input
  if (![userId, packId, requestId].every(requiredValue) || !STRIPE_PRICE_ID.test(priceId)) {
    throw new Error('Missing or invalid Stripe checkout parameters.')
  }
  if (!isHttpsUrl(config.successUrl) || !isHttpsUrl(config.cancelUrl)) {
    throw new Error('Stripe checkout requires HTTPS return URLs.')
  }
  const body = new URLSearchParams({
    mode: 'payment',
    ui_mode: 'hosted',
    success_url: config.successUrl,
    cancel_url: config.cancelUrl,
    'line_items[0][price]': priceId,
    'line_items[0][quantity]': '1',
    client_reference_id: userId,
    'metadata[game]': GAME,
    'metadata[purchaseType]': PURCHASE_TYPE,
    'metadata[userId]': userId,
    'metadata[packId]': packId,
  })
  const payload = stripeRecord(await requestStripe(config.secretKey, STRIPE_SESSIONS_URL, {
    method: 'POST',
    headers: { 'Idempotency-Key': checkoutIdempotencyKey(input) },
    body,
  }))
  if (!isHttpsUrl(payload?.url)) throw new Error('Stripe did not return an HTTPS checkout URL.')
  return payload.url
}

function isGameCheckout(metadata: Record<string, unknown> | undefined): boolean {
  return metadata?.game === GAME && metadata.purchaseType === PURCHASE_TYPE
}

function readBinding(session: Record<string, unknown>, metadata: Record<string, unknown> | undefined): CheckoutBinding {
  const { id, client_reference_id: reference } = session
  const { userId, packId } = metadata ?? {}
  if (typeof id !== 'string' || !STRIPE_SESSION_ID.test(id) || !requiredValue(userId)
      || !requiredValue(packId) || reference !== userId) {
    throw new InvalidStripeEvent('Stripe checkout identity is invalid.')
  }
  return { sessionId: id, userId, packId }
}

function requireLiveCheckout(secretKey: string, livemode: unknown): void {
  if (/^[sr]k_live_/.test(secretKey.trim()) && livemode !== true) {
    throw new InvalidStripeEvent('Stripe checkout is outside live mode.')
  }
}

function priceFromLineItems(value: unknown): string {
  const items = stripeRecord(value)
  const data: unknown = items?.data
  if (!Array.isArray(data) || typeof items?.has_more !== 'boolean') {
    throw new Error('Stripe did not return checkout line items.')
  }
  if (data.length !== 1 || items.has_more) {
    throw new InvalidStripeEvent('Stripe checkout must contain one line item.')
  }
  const item = stripeRecord(data[0])
  const priceId = stripeRecord(item?.price)?.id
  if (item?.quantity !== 1 || typeof priceId !== 'string' || !STRIPE_PRICE_ID.test(priceId)) {
    throw new InvalidStripeEvent('Stripe checkout line item has an invalid price or quantity.')
  }
  return priceId
}

async function retrievePaidCheckout(config: StripeConfig, binding: CheckoutBinding): Promise<VerifiedCheckout> {
  const url = `${STRIPE_SESSIONS_URL}/${encodeURIComponent(binding.sessionId)}?expand%5B%5D=line_items`
  const session = stripeRecord(await requestStripe(config.secretKey, url))
  if (!session) throw new Error('Stripe did not return the checkout session.')
  requireLiveCheckout(config.secretKey, session.livemode)
  const metadata = stripeRecord(session.metadata)
  const stored = readBinding(session, metadata)
  if (!isGameCheckout(metadata) || stored.sessionId !== binding.sessionId || stored.userId !== binding.userId
      || stored.packId !== binding.packId || session.mode !== 'payment') {
    throw new InvalidStripeEvent('Stripe checkout identity does not match the event.')
  }
  if (session.status !== 'complete' || session.payment_status !== 'paid') {
    throw new Error('Stripe has not confirmed the checkout payment.')
  }
  const { created } = session
  if (typeof created !== 'number' || !Number.isSafeInteger(created) || created <= 0) {
    throw new Error('Stripe did not return a valid checkout creation time.')
  }
  return { ...binding, created, priceId: priceFromLineItems(session.line_items) }
}

export async function verifyCheckout(config: StripeConfig, raw: string, signature: string): Promise<VerifiedCheckout | null> {
  const event = verifyStripeEvent(raw, signature, config.webhookSecret)
  if (!CHECKOUT_EVENTS.has(event.type)) return null
  const session = event.object
  const metadata = stripeRecord(session.metadata)
  if (!isGameCheckout(metadata)) return null
  requireLiveCheckout(config.secretKey, event.livemode)
  if (session.payment_status === 'unpaid' || session.payment_status === 'no_payment_required') return null
  if (session.mode !== 'payment' || session.payment_status !== 'paid') {
    throw new InvalidStripeEvent('Stripe checkout is not a paid one-time purchase.')
  }
  return retrievePaidCheckout(config, readBinding(session, metadata))
}
