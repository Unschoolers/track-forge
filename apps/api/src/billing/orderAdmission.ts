import type { ApiConfig } from '../infrastructure/config.js'
import type { Product } from './catalog.js'
import { billableProgress } from './fulfillment.js'
import { cancelUnpaidOrder, finishState, flagOrder, reviewState } from './orderState.js'
import { type BillingOrder, createOrder, newOrder, readOrder, replaceOrder } from './orders.js'
import { sealPlayToken } from './retrySecrets.js'
import type { StripeCheckoutNotice } from './stripe.js'

const NOTICE_RETRIES = 4
const FIRST_CHECK_MS = 60_000

function grantProjection(product: Product) {
  return product.kind === 'premium' ? { productId: product.id, seasonId: product.seasonId } :
    { productId: product.id, coins: product.coins }
}

async function openOrder(config: ApiConfig, seed: BillingOrder): Promise<BillingOrder> {
  const existing = await readOrder(config, seed.userId, seed.id)
  if (existing) return existing
  return createOrder(config, seed, await billableProgress(config, seed.userId))
}

export async function rememberStripeCheckout(config: ApiConfig, input: {
  userId: string; product: Product; sessionId: string; requestId?: string; now: number; notice?: StripeCheckoutNotice
}): Promise<BillingOrder> {
  const { userId, product, sessionId, requestId, now, notice } = input
  const seed = { ...newOrder(userId, 'stripe', sessionId, now), ...grantProjection(product),
    providerOrderId: sessionId, nextAttemptAt: now + FIRST_CHECK_MS, ...(requestId ? { requestId } : {}),
    ...(notice ? { stripeNotice: notice } : {}) }
  const order = await openOrder(config, seed)
  if (order.productId !== product.id) throw new Error('Stripe order product mismatch.')
  return notice ? recordStripeNotice(config, order, notice, now) : order
}

async function recordStripeNotice(config: ApiConfig, order: BillingOrder, notice: StripeCheckoutNotice, now: number): Promise<BillingOrder> {
  for (let attempt = 0; attempt < NOTICE_RETRIES; attempt++) {
    const current = await readOrder(config, order.userId, order.id)
    if (!current || current.status === 'review' || current.status === 'delivered') return current ?? order
    if (current.stripeNotice?.eventId === notice.eventId || newerNotice(current.stripeNotice, notice)) return current
    const reopen = current.status === 'cancelled' && notice.kind === 'paid'
    const document = { ...current, ...(reopen ? { status: 'pending' as const } : {}), stripeNotice: notice, nextAttemptAt: now }
    if (await replaceOrder(config, document)) return document
  }
  throw new Error('Stripe notice could not be saved.')
}

function newerNotice(current: StripeCheckoutNotice | undefined, received: StripeCheckoutNotice): boolean {
  if (!current) return false
  if (current.kind === 'paid' && received.kind !== 'paid') return true
  return current.kind === received.kind && current.occurredAt > received.occurredAt
}

export function rememberPlayToken(config: ApiConfig, input: {
  userId: string; token: string; key: Buffer; now: number; product?: Product; hint?: Product; requestId?: string
}): Promise<BillingOrder> {
  const { userId, token, key, now, product, hint, requestId } = input
  const order = newOrder(userId, 'play', token, now)
  const offerHint = !product ? hint?.id : undefined
  const seasonId = !product && hint?.kind === 'premium' ? hint.seasonId : undefined
  return openOrder(config, { ...order, sealedToken: sealPlayToken(token, order.id, key),
    ...(offerHint ? { offerHint } : {}), ...(seasonId ? { seasonId } : {}),
    ...(product ? grantProjection(product) : {}), ...(requestId ? { requestId } : {}),
  })
}

export async function rememberReversal(config: ApiConfig, input: {
  userId: string; provider: 'stripe' | 'play'; reference: string; providerOrderId?: string; reason: 'refunded' | 'disputed'; product?: Product; now: number
}): Promise<void> {
  const { userId, provider, reference, providerOrderId, reason, product, now } = input
  const seed = reviewState(newOrder(userId, provider, reference, now), reason, now)
  const order = await openOrder(config, { ...seed, ...(product ? grantProjection(product) : {}),
    ...(providerOrderId ? { providerOrderId } : {}) })
  if (order.failure !== reason) await flagOrder(config, order, reason, now)
}

export async function rememberPlayCancellation(config: ApiConfig, input: {
  userId: string; token: string; product?: Product; now: number
}) {
  const { userId, token, product, now } = input
  const seed = finishState(newOrder(userId, 'play', token, now), 'cancelled', now)
  const order = await openOrder(config, { ...seed, ...(product ? grantProjection(product) : {}) })
  return cancelUnpaidOrder(config, order, now)
}
