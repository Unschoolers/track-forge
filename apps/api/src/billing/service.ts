import { seasonAt } from '../admin/seasons/registry.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isRehearsalOwner } from '../progression/rehearsalOwner.js'
import { availableProducts, type Product, products } from './catalog.js'
import { deliverOrder } from './delivery.js'
import { billingActive, playNotificationSettings, playSettings, stripeSettings } from './deliveryConfig.js'
import { billableProgress } from './fulfillment.js'
import { rememberPlayCancellation, rememberPlayToken, rememberReversal, rememberStripeCheckout } from './orderAdmission.js'
import { type BillingOrder, type BillingProvider, findPlayOrder, isOrderReference, orderKey, playerOrders, readOrder } from './orders.js'
import { InvalidPlayPurchase, playAccountId, verifyPlay } from './play.js'
import { bindPlayAccount, playAccountOwner } from './playAccount.js'
import { verifyPlayNotification } from './playNotifications.js'
import { canResumeOrder, readReservation, releaseReservation, releaseUnlaunchedPlay, reserveForProduct, stripeSessionExpiry } from './reservation.js'
import { createCheckout, inspectStripeCheckout, InvalidStripeEvent, readStripeCheckoutNotice, type StripeConfig } from './stripe.js'
import { verifyStripeReview } from './stripeNotifications.js'
import { requireBillingPlayer } from './access.js'
import { orderMatchesMode } from './environment.js'

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_TOKEN_LENGTH = 8192

type PublicStatus = 'pending' | 'finalizing' | 'retrying' | 'review' | 'credited'
type OutstandingOrder = { id: string; kind: Product['kind']; seasonId?: string; status: Exclude<PublicStatus, 'credited'>; reference: string }

async function sales(config: ApiConfig, userId: string) {
  const progress = await billableProgress(config, userId)
  const season = await seasonAt(config, Date.now())
  const owner = season?.advanced ? await isRehearsalOwner(config, { userId, kind: 'registered' }) : false
  return { progress, season, products: availableProducts(progress, season, owner) }
}

function displayStatus(order: BillingOrder): PublicStatus {
  switch (order.status) {
    case 'retryable': return 'retrying'
    case 'credited-unfinalized': return 'finalizing'
    case 'review': return 'review'
    case 'delivered': return 'credited'
    default: return 'pending'
  }
}

function outstandingOrder(product: Product, reference: string, status: OutstandingOrder['status']): OutstandingOrder {
  return { id: product.id, kind: product.kind, ...(product.kind === 'premium' ? { seasonId: product.seasonId } : {}), status, reference }
}

async function outstanding(config: ApiConfig, userId: string, provider: BillingProvider, seasonId?: string): Promise<OutstandingOrder[]> {
  const result = (await playerOrders(config, userId, provider)).flatMap(order => {
    const product = products.find(candidate => candidate.id === (order.productId ?? order.offerHint))
    const status = displayStatus(order)
    return product && status !== 'credited' ? [outstandingOrder(product, order.reference, status)] : []
  })
  if (!seasonId) return result
  const reservation = await readReservation(config, userId, seasonId)
  if (!reservation || reservation.expiresAt <= Date.now() || result.some(row => row.id === reservation.productId)) return result
  const product = products.find(candidate => candidate.id === reservation.productId)
  if (product) result.push(outstandingOrder(product, reservation.providerOrder ?? reservation.reference, 'pending'))
  return result
}

export async function catalog(config: ApiConfig, userId: string, provider: string | null) {
  if (!billingActive() || !providerAvailable(config, provider)) return { offers: [] }
  const sale = await sales(config, userId)
  const premium = sale.products.find(item => item.kind === 'premium')
  const pending = await outstanding(config, userId, provider, premium?.seasonId)
  const play = provider === 'play'
  const offers = sale.products.map(({ id, kind, playProductId, ...values }) => {
    const reward = 'coins' in values ? { coins: values.coins } : { seasonId: values.seasonId }
    return { id, kind, ...reward, ...(play ? { playProductId } : {}) }
  })
  return { offers, ...(play ? { accountId: await bindPlayAccount(config, sale.progress) } : {}),
    ...(pending.length ? { outstanding: pending } : {}) }
}

function providerAvailable(config: ApiConfig, provider: string | null): provider is BillingProvider {
  return provider === 'play' ? Boolean(playSettings(config)) : provider === 'stripe' && Boolean(stripeSettings(config))
}

function unavailable(): never {
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Purchases unavailable.')
}

function purchaseRequest(body: Record<string, unknown>) {
  const { id, requestId } = body
  if (typeof id !== 'string' || typeof requestId !== 'string' || !REQUEST_ID.test(requestId))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid purchase request.')
  return { id, requestId: requestId.toLowerCase() }
}

async function availableOffer(config: ApiConfig, userId: string, id: string): Promise<Product> {
  const product = (await sales(config, userId)).products.find(item => item.id === id)
  if (!product) throw new HttpError(HTTP_STATUS.conflict, 'Offer unavailable.')
  return product
}

export async function checkout(config: ApiConfig, userId: string, body: Record<string, unknown>) {
  const stripe = stripeSettings(config)
  if (!stripe || !billingActive()) return unavailable()
  const { id, requestId } = purchaseRequest(body)
  if (body.reference !== undefined) return resumeStripe(config, stripe, userId, id, body.reference)
  const product = await availableOffer(config, userId, id)
  const now = Date.now()
  const reservation = product.kind === 'premium' ? await reserveForProduct(config, product, userId, { provider: 'stripe', requestId, now }) : undefined
  const session = await createCheckout(stripe, { userId, packId: product.id, priceId: product.stripePriceId, requestId,
    ...(reservation ? { expiresAt: stripeSessionExpiry(reservation.startedAt) } : {}) })
  await rememberStripeCheckout(config, { userId, product, requestId, now, sessionId: session.sessionId })
  return { url: session.url }
}

function checkoutReference(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('order:stripe:') || !isOrderReference(value))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid checkout reference.')
  return value
}

async function resumeStripe(config: ApiConfig, stripe: StripeConfig, userId: string, productId: string, reference: unknown) {
  const product = products.find(item => item.id === productId)
  const order = await readOrder(config, userId, checkoutReference(reference))
  if (!product || order?.status !== 'pending' || !order.providerOrderId || order.productId !== productId ||
    !await canResumeOrder(config, order, Date.now())) throw new HttpError(HTTP_STATUS.conflict, 'Checkout is no longer open.')
  const checkout = await inspectStripeCheckout(stripe, {
    sessionId: order.providerOrderId, userId, packId: productId,
    ...(order.requestId ? { requestId: order.requestId } : {}),
  })
  if (checkout.status !== 'pending' || !checkout.openUrl || checkout.openPriceId !== product.stripePriceId)
    throw new HttpError(HTTP_STATUS.conflict, 'Checkout is no longer open.')
  return { url: checkout.openUrl }
}

export async function reservePlay(config: ApiConfig, userId: string, body: Record<string, unknown>) {
  if (!playSettings(config) || !billingActive()) return unavailable()
  const { id, requestId } = purchaseRequest(body)
  const product = await availableOffer(config, userId, id)
  if (product.kind !== 'premium') throw new HttpError(HTTP_STATUS.conflict, 'Offer does not require a reservation.')
  const reservation = await reserveForProduct(config, product, userId, { provider: 'play', requestId, now: Date.now() })
  return { status: 'reserved', reference: reservation.reference, expiresAt: reservation.expiresAt }
}

export async function cancelPlay(config: ApiConfig, userId: string, body: Record<string, unknown>) {
  if (!playSettings(config) || !billingActive()) return unavailable()
  const { id, requestId } = purchaseRequest(body)
  const product = products.find(item => item.id === id)
  if (product?.kind === 'premium') await releaseUnlaunchedPlay(config, userId, product, requestId)
  return { status: 'cancelled' }
}

export async function webhook(config: ApiConfig, raw: string, signature: string) {
  const stripe = stripeSettings(config)
  if (!stripe || !billingActive()) return unavailable()
  const review = await verifyStripeReview(stripe, raw, signature)
  if (review) {
    const product = products.find(item => item.id === review.packId)
    if (!orderMatchesMode(config, review.packId)) throw new InvalidStripeEvent('Payment is outside the configured mode.')
    await requireBillingPlayer(config, review.userId)
    await rememberReversal(config, { userId: review.userId, provider: 'stripe', reference: review.reference,
      providerOrderId: review.reference, reason: review.reason, now: Date.now(), ...(product ? { product } : {}) })
    return
  }
  const notice = readStripeCheckoutNotice(stripe, raw, signature)
  if (!notice) return
  await requireBillingPlayer(config, notice.userId)
  const product = products.find(item => item.id === notice.packId)
  if (!product || !orderMatchesMode(config, product.id)) throw new InvalidStripeEvent('Unknown price.')
  const order = await rememberStripeCheckout(config, { userId: notice.userId, product, notice, sessionId: notice.sessionId,
    now: Date.now(), ...(notice.requestId ? { requestId: notice.requestId } : {}) })
  await deliverOrder(config, order, { immediate: true })
}

function paymentToken(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_TOKEN_LENGTH) throw new InvalidPlayPurchase()
  return value
}

function playResponse(order: BillingOrder) {
  if (order.status === 'cancelled') throw new InvalidPlayPurchase()
  return { status: displayStatus(order), reference: order.reference }
}

export async function submitPlay(config: ApiConfig, userId: string, body: Record<string, unknown>) {
  const settings = playSettings(config)
  if (!settings || !billingActive()) return unavailable()
  const token = paymentToken(body.token)
  const existing = await readOrder(config, userId, orderKey('play', token))
  if (existing) return playResponse(await deliverOrder(config, existing))
  const verified = await verifyPlay(settings.play, token, userId)
  const product = verified ? products.find(item => item.playProductId === verified.productId) : undefined
  if (verified && !product) throw new InvalidPlayPurchase()
  const hint = products.find(item => item.id === body.id)
  const requestId = typeof body.requestId === 'string' && REQUEST_ID.test(body.requestId) ? body.requestId.toLowerCase() : undefined
  const order = await rememberPlayToken(config, { userId, token, key: settings.encryptionKey, now: Date.now(),
    ...(product ? { product } : {}), ...(hint ? { hint } : {}), ...(requestId ? { requestId } : {}) })
  return playResponse(await deliverOrder(config, order, { immediate: true, playVerification: { verified } }))
}

export async function playNotification(config: ApiConfig, raw: string, authorization: string) {
  const notification = playNotificationSettings(config)
  const settings = playSettings(config)
  if (!notification || !settings || !billingActive()) return unavailable()
  const notice = await verifyPlayNotification(notification, raw, authorization)
  if (!notice) return
  const token = paymentToken(notice.reference)
  const userId = await notificationOwner(config, token, notice.accountId)
  if (!userId) return
  const product = products.find(item => item.playProductId === notice.productId)
  await applyPlayNotice(config, { userId, token, ...notice, key: settings.encryptionKey, ...(product ? { product } : {}) })
}

async function notificationOwner(config: ApiConfig, token: string, accountId?: string): Promise<string | undefined> {
  const existing = await findPlayOrder(config, token)
  const userId = existing?.userId ?? (accountId ? await playAccountOwner(config, accountId) : undefined)
  if (userId && (!accountId || playAccountId(userId) === accountId)) return userId
}

async function applyPlayNotice(config: ApiConfig, payment: {
  userId: string; token: string; key: Buffer; reason: 'canceled' | 'voided' | 'purchased'; orderId?: string; product?: Product
}) {
  const { userId, token, key, reason, orderId, product } = payment
  const now = Date.now()
  const grant = product ? { product } : {}
  if (reason === 'canceled') {
    const order = await rememberPlayCancellation(config, { userId, token, now, ...grant })
    if (order.status === 'cancelled') await releaseReservation(config, order)
    return
  }
  if (reason === 'voided') {
    await rememberReversal(config, { userId, provider: 'play', reference: token, reason: 'refunded',
      now, ...grant, ...(orderId ? { providerOrderId: orderId } : {}) })
    return
  }
  const order = await rememberPlayToken(config, { userId, token, key, now, ...grant })
  await deliverOrder(config, order, { immediate: true })
}
