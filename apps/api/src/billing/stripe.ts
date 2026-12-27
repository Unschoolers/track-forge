import { createHash } from 'node:crypto'
import { InvalidStripeEvent, stripeRecord, verifyStripeEvent } from './stripeWebhook.js'

export { InvalidStripeEvent } from './stripeWebhook.js'

const STRIPE_SESSIONS_URL = 'https://api.stripe.com/v1/checkout/sessions'
const STRIPE_REQUEST_TIMEOUT_MS = 10_000
const MILLISECONDS_PER_SECOND = 1000
const STRIPE_PRICE_ID = /^price_[A-Za-z0-9_]+$/
const STRIPE_SESSION_ID = /^cs_[A-Za-z0-9_]+$/
const STRIPE_PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9_]+$/
const CURRENCY = /^[a-z]{3}$/
const STRIPE_PADDED_CURRENCIES = new Set(['isk', 'ugx'])
const STRIPE_PADDED_SCALE = 100
const GAME = 'wheeligans'
const PURCHASE_TYPE = 'game_product'
const CHECKOUT_EVENTS: ReadonlyMap<string, StripeCheckoutNotice['kind']> = new Map([
  ['checkout.session.completed', 'paid'],
  ['checkout.session.async_payment_succeeded', 'paid'],
  ['checkout.session.expired', 'expired'],
  ['checkout.session.async_payment_failed', 'async_failed'],
] as const)

export interface StripeConfig {
  readonly secretKey: string
  readonly webhookSecret: string
  readonly successUrl: string
  readonly cancelUrl: string
  readonly testMode?: boolean
}

interface CheckoutInput {
  readonly userId: string
  readonly packId: string
  readonly priceId: string
  readonly requestId: string
  readonly expiresAt?: number
}

interface CreatedCheckout {
  readonly sessionId: string
  readonly url: string
  readonly expiresAt: number
}

export type CheckoutBinding = {
  readonly sessionId: string
  readonly userId: string
  readonly packId: string
  readonly requestId?: string
}

type CheckoutAmount = {
  readonly amount: number
  readonly currency: string
}

type CheckoutPayment = CheckoutAmount & {
  readonly paymentIntentId: string
}

type CheckoutNotice = CheckoutBinding & {
  readonly eventId: string
  readonly occurredAt: number
}

export type StripeCheckoutNotice = CheckoutNotice & (
  | ({ readonly kind: 'paid' } & CheckoutPayment)
  | { readonly kind: 'expired' | 'async_failed' }
)

interface VerifiedCheckout extends CheckoutBinding, CheckoutPayment {
  readonly amountMinor: number
  readonly priceId: string
  readonly created: number
}

export type StripeCheckoutStatus =
  | ({ readonly status: 'paid' } & VerifiedCheckout)
  | { readonly status: 'pending'; readonly completed?: boolean; readonly openUrl?: string; readonly openPriceId?: string }
  | { readonly status: 'cancelled' }

export class ReversedStripePayment extends InvalidStripeEvent {
  constructor(readonly reason: 'refunded' | 'disputed') {
    super('Stripe checkout payment requires review.')
  }
}

function requiredValue(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function checkoutIdempotencyKey({ userId, requestId }: CheckoutInput): string {
  const scope = createHash('sha256').update(JSON.stringify([userId, requestId])).digest('hex')
  return `${GAME}-checkout-${scope}`
}

function requireStripeKey(config: StripeConfig): void {
  const pattern = config.testMode ? /^[sr]k_test_/ : /^[sr]k_live_/
  if (!pattern.test(config.secretKey.trim())) throw new Error('Stripe key is outside the configured mode.')
}

async function requestStripe(config: StripeConfig, url: string, init: RequestInit = {}): Promise<unknown> {
  requireStripeKey(config)
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${config.secretKey.trim()}`)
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

function checkoutBody(config: StripeConfig, input: CheckoutInput): URLSearchParams {
  return new URLSearchParams({
    mode: 'payment',
    success_url: config.successUrl,
    cancel_url: config.cancelUrl,
    ...(input.expiresAt === undefined ? {} : { expires_at: String(input.expiresAt) }),
    'adaptive_pricing[enabled]': 'false',
    'line_items[0][price]': input.priceId,
    'line_items[0][quantity]': '1',
    client_reference_id: input.userId,
    'metadata[game]': GAME,
    'metadata[purchaseType]': PURCHASE_TYPE,
    'metadata[userId]': input.userId,
    'metadata[packId]': input.packId,
    'metadata[requestId]': input.requestId,
  })
}

function createdCheckout(config: StripeConfig, value: unknown, expiresAt: number | undefined): CreatedCheckout {
  const payload = stripeRecord(value)
  if (!isHttpsUrl(payload?.url)) throw new Error('Stripe did not return an HTTPS checkout URL.')
  const { id, url, expires_at } = payload
  if (typeof id !== 'string' || !STRIPE_SESSION_ID.test(id) || !positiveInteger(expires_at)
      || (expiresAt !== undefined && expires_at !== expiresAt)) {
    throw new Error('Stripe did not return the requested checkout session.')
  }
  requireStripeMode(config, payload.livemode)
  return { sessionId: id, url, expiresAt: expires_at }
}

export async function createCheckout(config: StripeConfig, input: CheckoutInput): Promise<CreatedCheckout> {
  const { userId, packId, priceId, requestId, expiresAt } = input
  if (![userId, packId, requestId].every(requiredValue) || !STRIPE_PRICE_ID.test(priceId)
      || (expiresAt !== undefined && !positiveInteger(expiresAt))) {
    throw new Error('Missing or invalid Stripe checkout parameters.')
  }
  if (!isHttpsUrl(config.successUrl) || !isHttpsUrl(config.cancelUrl)) {
    throw new Error('Stripe checkout requires HTTPS return URLs.')
  }
  const payload = await requestStripe(config, STRIPE_SESSIONS_URL, {
    method: 'POST',
    headers: { 'Idempotency-Key': checkoutIdempotencyKey(input) },
    body: checkoutBody(config, input),
  })
  return createdCheckout(config, payload, expiresAt)
}

export function isGameCheckout(session: Record<string, unknown>): boolean {
  const metadata = stripeRecord(session.metadata)
  return metadata?.game === GAME && metadata.purchaseType === PURCHASE_TYPE
}

export function readCheckoutBinding(session: Record<string, unknown>): CheckoutBinding {
  const { id, client_reference_id: reference } = session
  const { userId, packId, requestId } = stripeRecord(session.metadata) ?? {}
  if (typeof id !== 'string' || !STRIPE_SESSION_ID.test(id) || !requiredValue(userId)
      || !requiredValue(packId) || reference !== userId) {
    throw new InvalidStripeEvent('Stripe checkout identity is invalid.')
  }
  if (requestId === undefined) return { sessionId: id, userId, packId }
  if (!requiredValue(requestId)) throw new InvalidStripeEvent('Stripe purchase request is invalid.')
  return { sessionId: id, userId, packId, requestId }
}

export function requireStripeMode(config: StripeConfig, livemode: unknown): void {
  if (livemode !== !config.testMode) throw new InvalidStripeEvent('Stripe event is outside the configured mode.')
}

export function stripePaymentIntentId(value: unknown): string | undefined {
  const id = typeof value === 'string' ? value : stripeRecord(value)?.id
  return typeof id === 'string' && STRIPE_PAYMENT_INTENT_ID.test(id) ? id : undefined
}

function checkoutAmount(session: Record<string, unknown>): CheckoutAmount {
  const { amount_total: amount, currency } = session
  if (!positiveInteger(amount) || typeof currency !== 'string' || !CURRENCY.test(currency)) {
    throw new InvalidStripeEvent('Stripe checkout is missing a valid amount or currency.')
  }
  return { amount, currency }
}

function checkoutPayment(session: Record<string, unknown>): CheckoutPayment {
  const paymentIntentId = stripePaymentIntentId(session.payment_intent)
  if (!paymentIntentId) throw new InvalidStripeEvent('Stripe checkout is missing a valid payment intent.')
  return { ...checkoutAmount(session), paymentIntentId }
}

function singleLineItem(value: unknown) {
  const items = stripeRecord(value)
  if (!items || !Array.isArray(items.data) || typeof items.has_more !== 'boolean') {
    throw new Error('Stripe did not return checkout line items.')
  }
  if (items.data.length !== 1 || items.has_more) {
    throw new InvalidStripeEvent('Stripe checkout must contain one line item.')
  }
  const item = stripeRecord(items.data[0])
  const price = stripeRecord(item?.price)
  if (item?.quantity !== 1 || typeof price?.id !== 'string' || !STRIPE_PRICE_ID.test(price.id)) {
    throw new InvalidStripeEvent('Stripe checkout line item has an invalid price or quantity.')
  }
  return { item, price, priceId: price.id }
}

function priceFromLineItems(value: unknown, payment: CheckoutAmount): string {
  const { item, price, priceId } = singleLineItem(value)
  if (price.type !== 'one_time' || price.unit_amount !== payment.amount || price.currency !== payment.currency
      || item.amount_total !== payment.amount || item.currency !== payment.currency) {
    throw new InvalidStripeEvent('Stripe checkout total does not match its one-time price.')
  }
  return priceId
}

function requireUnreversedCharge(charge: Record<string, unknown>): void {
  if (charge.disputed === true) throw new ReversedStripePayment('disputed')
  if (charge.refunded === true || positiveInteger(charge.amount_refunded)) throw new ReversedStripePayment('refunded')
  if (charge.disputed !== false || charge.refunded !== false || charge.amount_refunded !== 0) {
    throw new InvalidStripeEvent('Stripe charge is missing refund or dispute status.')
  }
}

function verifyCharge(config: StripeConfig, intent: Record<string, unknown>, payment: CheckoutPayment): void {
  const charge = stripeRecord(intent.latest_charge)
  if (charge?.status !== 'succeeded' || charge.paid !== true || !requiredValue(charge.id)
      || stripePaymentIntentId(charge.payment_intent) !== payment.paymentIntentId
      || charge.amount_captured !== payment.amount || charge.currency !== payment.currency) {
    throw new InvalidStripeEvent('Stripe charge does not match the checkout payment.')
  }
  requireStripeMode(config, charge.livemode)
  requireUnreversedCharge(charge)
}

function verifyPaymentIntent(config: StripeConfig, value: unknown, payment: CheckoutPayment): void {
  const intent = stripeRecord(value)
  if (intent?.status !== 'succeeded' || intent.amount !== payment.amount
      || intent.amount_received !== payment.amount || intent.currency !== payment.currency) {
    throw new InvalidStripeEvent('Stripe payment intent does not match the checkout payment.')
  }
  requireStripeMode(config, intent.livemode)
  verifyCharge(config, intent, payment)
}

function verifyCheckoutBinding(session: Record<string, unknown>, expected: CheckoutBinding): CheckoutBinding {
  const stored = readCheckoutBinding(session)
  const requestMismatch = expected.requestId !== undefined && stored.requestId !== expected.requestId
  if (!isGameCheckout(session) || stored.sessionId !== expected.sessionId || stored.userId !== expected.userId
      || stored.packId !== expected.packId || requestMismatch || session.mode !== 'payment') {
    throw new InvalidStripeEvent('Stripe checkout identity does not match the purchase.')
  }
  return stored
}

function verifySignedPayment(payment: CheckoutPayment, notice: StripeCheckoutNotice | undefined): void {
  if (notice?.kind === 'paid' && (notice.paymentIntentId !== payment.paymentIntentId
      || notice.amount !== payment.amount || notice.currency !== payment.currency)) {
    throw new InvalidStripeEvent('Stripe checkout payment does not match the signed event.')
  }
}

function checkoutAmountMinor({ amount, currency }: CheckoutAmount): number {
  if (!STRIPE_PADDED_CURRENCIES.has(currency)) return amount
  if (amount % STRIPE_PADDED_SCALE !== 0) throw new InvalidStripeEvent('Stripe checkout amount has invalid currency precision.')
  return amount / STRIPE_PADDED_SCALE
}

function readPaidCheckout(
  config: StripeConfig,
  session: Record<string, unknown>,
  binding: CheckoutBinding,
  notice?: StripeCheckoutNotice,
): VerifiedCheckout {
  const { created } = session
  if (!positiveInteger(created)) throw new Error('Stripe did not return a valid checkout creation time.')
  const payment = checkoutPayment(session)
  verifySignedPayment(payment, notice)
  verifyPaymentIntent(config, session.payment_intent, payment)
  return {
    ...binding,
    ...payment,
    amountMinor: checkoutAmountMinor(payment),
    created,
    priceId: priceFromLineItems(session.line_items, payment),
  }
}

function checkoutCancelled(session: Record<string, unknown>, notice?: StripeCheckoutNotice): boolean {
  if (session.status === 'expired') return true
  const intent = stripeRecord(session.payment_intent)
  if (intent?.status === 'canceled') return true
  return notice?.kind === 'async_failed' && session.status === 'complete' && intent?.status === 'requires_payment_method'
}

function pendingCheckout(session: Record<string, unknown>): StripeCheckoutStatus {
  if (session.status === 'complete' && session.payment_status === 'unpaid') return { status: 'pending', completed: true }
  const { url, expires_at: expiresAt } = session
  if (session.status === 'open' && isHttpsUrl(url) && positiveInteger(expiresAt)
      && expiresAt > Date.now() / MILLISECONDS_PER_SECOND) {
    const openPriceId = priceFromLineItems(session.line_items, checkoutAmount(session))
    return { status: 'pending', openUrl: url, openPriceId }
  }
  return { status: 'pending' }
}

export async function inspectStripeCheckout(
  config: StripeConfig,
  binding: CheckoutBinding,
  notice?: StripeCheckoutNotice,
): Promise<StripeCheckoutStatus> {
  if (!STRIPE_SESSION_ID.test(binding.sessionId)) throw new InvalidStripeEvent('Stripe checkout identity is invalid.')
  const query = new URLSearchParams([['expand[]', 'line_items'], ['expand[]', 'payment_intent.latest_charge']])
  const session = stripeRecord(await requestStripe(config, `${STRIPE_SESSIONS_URL}/${binding.sessionId}?${query}`))
  if (!session) throw new Error('Stripe did not return the checkout session.')
  requireStripeMode(config, session.livemode)
  const stored = verifyCheckoutBinding(session, binding)
  if (session.status === 'complete' && session.payment_status === 'paid') {
    return { status: 'paid', ...readPaidCheckout(config, session, stored, notice) }
  }
  if (checkoutCancelled(session, notice)) return { status: 'cancelled' }
  return pendingCheckout(session)
}

export function readStripeCheckoutNotice(
  config: StripeConfig,
  raw: string,
  signature: string,
): StripeCheckoutNotice | null {
  const { id: eventId, type, livemode, occurredAt, object: session } = verifyStripeEvent(raw, signature, config.webhookSecret)
  const kind = CHECKOUT_EVENTS.get(type)
  if (!kind || !isGameCheckout(session)) return null
  requireStripeMode(config, livemode)
  requireStripeMode(config, session.livemode)
  if (session.mode !== 'payment') throw new InvalidStripeEvent('Stripe checkout is not a one-time purchase.')
  if (kind === 'paid' && session.payment_status !== 'paid') return null
  const notice = { ...readCheckoutBinding(session), eventId, occurredAt }
  return kind === 'paid' ? { ...notice, kind, ...checkoutPayment(session) } : { ...notice, kind }
}

export async function verifyCheckout(config: StripeConfig, raw: string, signature: string): Promise<VerifiedCheckout | null> {
  const notice = readStripeCheckoutNotice(config, raw, signature)
  if (notice?.kind !== 'paid') return null
  const checkout = await inspectStripeCheckout(config, notice, notice)
  if (checkout.status !== 'paid') throw new Error('Stripe has not confirmed the checkout payment.')
  const { status: _status, ...paid } = checkout
  return paid
}

export async function findStripeCheckoutForPayment(
  config: StripeConfig,
  paymentIntentId: string,
): Promise<CheckoutBinding | null> {
  const query = new URLSearchParams({ payment_intent: paymentIntentId, limit: '2' })
  const response = stripeRecord(await requestStripe(config, `${STRIPE_SESSIONS_URL}?${query}`))
  if (!Array.isArray(response?.data) || response.has_more !== false || response.data.length > 1) {
    throw new Error('Stripe did not return an unambiguous checkout session.')
  }
  const session = stripeRecord(response.data[0])
  if (!session || !isGameCheckout(session)) return null
  requireStripeMode(config, session.livemode)
  if (session.mode !== 'payment' || stripePaymentIntentId(session.payment_intent) !== paymentIntentId) {
    throw new InvalidStripeEvent('Stripe checkout does not match the payment under review.')
  }
  return readCheckoutBinding(session)
}
