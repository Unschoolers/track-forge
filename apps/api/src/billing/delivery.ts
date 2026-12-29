import type { OperationInput } from '@azure/cosmos'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { products, type Product } from './catalog.js'
import { playSettings, stripeSettings } from './deliveryConfig.js'
import { BillingReview, fulfill, type Payment } from './fulfillment.js'
import { claimOrder, finishState, latestClaim, retryState, reviewState, updateClaim, waitState } from './orderState.js'
import { type BillingOrder, type OrderFailure, readOrder } from './orders.js'
import { acknowledgePlay, CanceledPlayPurchase, consumePlay, InvalidPlayPurchase, readPlayOrderAmount, verifyPlay } from './play.js'
import { holdPendingReservation, releaseReservation, requireMatchingReservation } from './reservation.js'
import { openPlayToken } from './retrySecrets.js'
import { inspectStripeCheckout, InvalidStripeEvent, ReversedStripePayment } from './stripe.js'
import { orderMatchesMode } from './environment.js'

const MS_PER_SECOND = 1000

type PlayVerification = { readonly verified: Awaited<ReturnType<typeof verifyPlay>> }
type VerifiedPayment = {
  readonly status: 'paid'
  readonly payment: Payment
  readonly providerOrderId?: string
  readonly finish?: () => Promise<void>
}
type Probe = VerifiedPayment | { status: 'pending'; completed?: boolean } | { status: 'cancelled' }

function findProduct(productId: string, stripePrice?: string): Product {
  const product = products.find(candidate => stripePrice === undefined ? candidate.playProductId === productId :
    candidate.id === productId && candidate.stripePriceId === stripePrice)
  if (!product) throw new BillingReview('unknown-product', 'Payment has an unknown product.')
  return product
}

async function inspectStripe(config: ApiConfig, order: BillingOrder): Promise<Probe> {
  const stripe = stripeSettings(config)
  if (!stripe || !order.providerOrderId || !order.productId) throw new Error('Stripe order unavailable.')
  const result = await inspectStripeCheckout(stripe, {
    sessionId: order.providerOrderId, userId: order.userId, packId: order.productId,
    ...(order.requestId ? { requestId: order.requestId } : {}),
  }, order.stripeNotice)
  if (result.status !== 'paid') return result
  const product = findProduct(result.packId, result.priceId)
  return {
    status: 'paid',
    payment: { userId: order.userId, provider: 'stripe', reference: result.sessionId, product,
      purchasedAt: result.created * MS_PER_SECOND, amount: { currency: result.currency, amountMinor: result.amountMinor } },
  }
}

async function inspectPlay(config: ApiConfig, order: BillingOrder, verification?: PlayVerification): Promise<Probe> {
  const settings = playSettings(config)
  if (!settings) throw new Error('Play order unavailable.')
  if (!order.sealedToken) throw new BillingReview('token-unavailable', 'Missing payment credential.')
  const { play, encryptionKey } = settings
  const token = openPlayToken(order.sealedToken, order.id, encryptionKey)
  const paid = verification ? verification.verified : await verifyPlay(play, token, order.userId)
  if (!paid) return { status: 'pending' }
  const product = findProduct(paid.productId)
  const finalized = product.kind === 'coins' ? paid.consumed : paid.acknowledged
  const finish = product.kind === 'coins' ? consumePlay : acknowledgePlay
  const amount = paid.orderId ? await readPlayOrderAmount(play, token, paid.orderId) : undefined
  return {
    status: 'paid',
    payment: { userId: order.userId, provider: 'play', reference: token, product, purchasedAt: paid.completedAt, finalized,
      ...(amount ? { amount } : {}) },
    ...(paid.orderId ? { providerOrderId: paid.orderId } : {}),
    ...(finalized ? {} : { finish: () => finish(play, token, paid.productId) }),
  }
}

function rememberPayment(order: BillingOrder, verified: VerifiedPayment): BillingOrder {
  const { payment, providerOrderId } = verified
  const { product, purchasedAt, amount } = payment
  const grant = product.kind === 'coins' ? { coins: product.coins } : { seasonId: product.seasonId }
  const { seasonId: _season, coins: _coins, ...current } = order
  return { ...current, ...grant, productId: product.id, purchasedAt, ...amount,
    ...(providerOrderId ? { providerOrderId } : {}) }
}

function creditGuard(order: BillingOrder, grantedAt: number): OperationInput {
  if (!order.lease || !order._etag) throw new Error('Missing billing credit lease.')
  return {
    operationType: 'Patch', id: order.id, ifMatch: order._etag,
    resourceBody: {
      condition: `FROM c WHERE c._etag = ${JSON.stringify(order._etag)} AND c.lease.id = ${JSON.stringify(order.lease.id)}`,
      operations: [
        { op: 'set', path: '/creditedAt', value: grantedAt },
        { op: 'set', path: '/updatedAt', value: grantedAt },
        { op: 'set', path: '/status', value: 'credited-unfinalized' },
      ],
    },
  }
}

async function verifyReservation(config: ApiConfig, order: BillingOrder): Promise<void> {
  if (!await requireMatchingReservation(config, order, Date.now()))
    throw new BillingReview('premium-reservation-conflict', 'Another Premium checkout is in progress.')
}

async function credit(config: ApiConfig, lease: BillingOrder, verified: VerifiedPayment, now: number): Promise<BillingOrder> {
  await updateClaim(config, lease, current => rememberPayment(current, verified))
  const order = await latestClaim(config, lease)
  if (!order) return await readOrder(config, lease.userId, lease.id) ?? lease
  await fulfill(config, verified.payment, {
    beforeCredit: () => verifyReservation(config, order),
    operation: grantedAt => creditGuard(order, grantedAt),
  })
  return updateClaim(config, lease, current => ({
    ...current, status: 'credited-unfinalized', creditedAt: current.creditedAt ?? now, updatedAt: now,
  }))
}

function reviewReason(error: unknown): OrderFailure | undefined {
  if (error instanceof BillingReview || error instanceof ReversedStripePayment) return error.reason
  if (error instanceof InvalidStripeEvent || error instanceof InvalidPlayPurchase) return 'invalid-payment'
  if (error instanceof HttpError && [HTTP_STATUS.conflict, HTTP_STATUS.gone, HTTP_STATUS.forbidden].some(code => error.status === code))
    return 'inventory-unavailable'
}

function failedOrder(order: BillingOrder, error: unknown, phase: OrderFailure, now: number): BillingOrder {
  const reason = reviewReason(error)
  return reason ? reviewState(order, reason, now) : retryState(order, phase, now)
}

async function waitForPayment(config: ApiConfig, order: BillingOrder, now: number, completed?: boolean): Promise<BillingOrder> {
  if (order.provider === 'play' || completed) await holdPendingReservation(config, order)
  return updateClaim(config, order, current => waitState(current, now))
}

async function settle(config: ApiConfig, order: BillingOrder, result: Probe, now: number): Promise<BillingOrder> {
  if (result.status === 'pending') return waitForPayment(config, order, now, result.completed)
  if (result.status === 'cancelled') {
    if (order.creditedAt !== undefined) return updateClaim(config, order, current => reviewState(current, 'refunded', now))
    await releaseReservation(config, order)
    return updateClaim(config, order, current => finishState(current, 'cancelled', now))
  }
  const credited = await credit(config, order, result, now)
  if (credited.lease?.id !== order.lease?.id) return credited
  try {
    await result.finish?.()
    const delivered = await updateClaim(config, order, current => finishState(current, 'delivered', now))
    await releaseReservation(config, delivered)
    return delivered
  } catch (error) {
    return updateClaim(config, order, current => failedOrder(current, error, 'finalization-unavailable', now))
  }
}

export async function deliverOrder(config: ApiConfig, order: BillingOrder, options: {
  readonly immediate?: boolean; readonly now?: number; readonly playVerification?: PlayVerification
} = {}): Promise<BillingOrder> {
  if (!orderMatchesMode(config, order.productId)) return order
  const now = options.now ?? Date.now()
  const owned = await claimOrder(config, order, now, options.immediate ?? false)
  if (!owned) return await readOrder(config, order.userId, order.id) ?? order
  let result: Probe
  try {
    result = owned.provider === 'stripe' ? await inspectStripe(config, owned) : await inspectPlay(config, owned, options.playVerification)
  } catch (error) {
    if (!(error instanceof CanceledPlayPurchase))
      return updateClaim(config, owned, current => failedOrder(current, error, 'provider-unavailable', now))
    result = { status: 'cancelled' }
  }
  try {
    return await settle(config, owned, result, now)
  } catch (error) {
    return updateClaim(config, owned, current => failedOrder(current, error, 'delivery-unavailable', now))
  }
}
