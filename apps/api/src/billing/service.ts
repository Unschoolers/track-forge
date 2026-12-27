import { seasonAt } from '../admin/seasons/registry.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isRehearsalOwner } from '../progression/rehearsalOwner.js'
import { availableProducts, products } from './catalog.js'
import { billableProgress, fulfill } from './fulfillment.js'
import { acknowledgePlay, consumePlay, InvalidPlayPurchase, playAccountId, verifyPlay } from './play.js'
import { createCheckout, InvalidStripeEvent, verifyCheckout } from './stripe.js'

const MS_PER_SECOND = 1000

function stripeConfig() {
  const { STRIPE_SECRET_KEY: secretKey, STRIPE_WEBHOOK_SECRET: webhookSecret,
    STRIPE_SUCCESS_URL: successUrl, STRIPE_CANCEL_URL: cancelUrl } = process.env
  if (secretKey?.startsWith('sk_live_') && webhookSecret && successUrl && cancelUrl)
    return { secretKey, webhookSecret, successUrl, cancelUrl }
  return undefined
}

function playConfig() {
  const { GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL: clientEmail, GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY: privateKey } = process.env
  return clientEmail && privateKey ? { clientEmail, privateKey } : undefined
}

async function sales(config: ApiConfig, userId: string) {
  const progress = await billableProgress(config, userId)
  const season = await seasonAt(config, Date.now())
  const owner = season?.advanced ? await isRehearsalOwner(config, { userId, kind: 'registered' }) : false
  return availableProducts(progress, season, owner)
}

export async function catalog(config: ApiConfig, userId: string, provider: string | null) {
  const play = provider === 'play'
  if (!products.length || !(play ? playConfig() : provider === 'stripe' && stripeConfig())) return { offers: [] }
  const offers = (await sales(config, userId)).map(({ id, kind, playProductId, ...values }) => {
    const reward = 'coins' in values ? { coins: values.coins } : { seasonId: values.seasonId }
    return { id, kind, ...reward, ...(play ? { playProductId } : {}) }
  })
  return { offers, ...(play ? { accountId: playAccountId(userId) } : {}) }
}

function unavailable(): never {
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Purchases unavailable.')
}

export async function checkout(config: ApiConfig, userId: string, body: Record<string, unknown>) {
  const stripe = stripeConfig()
  if (!stripe || !products.length) return unavailable()
  const { id, requestId } = body
  if (typeof requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(requestId))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid purchase request.')
  const product = (await sales(config, userId)).find(item => item.id === id)
  if (!product) throw new HttpError(HTTP_STATUS.conflict, 'Offer unavailable.')
  return { url: await createCheckout(stripe, { userId, packId: product.id, priceId: product.stripePriceId, requestId }) }
}

export async function webhook(config: ApiConfig, raw: string, signature: string) {
  const stripe = stripeConfig()
  if (!stripe || !products.length) return unavailable()
  const paid = await verifyCheckout(stripe, raw, signature)
  if (!paid) return
  const product = products.find(item => item.id === paid.packId && item.stripePriceId === paid.priceId)
  if (!product) throw new InvalidStripeEvent('Unknown price.')
  await fulfill(config, { product, userId: paid.userId, provider: 'stripe', reference: paid.sessionId, purchasedAt: paid.created * MS_PER_SECOND })
}

export async function submitPlay(config: ApiConfig, userId: string, body: Record<string, unknown>) {
  const play = playConfig()
  if (!play || !products.length) return unavailable()
  const { token } = body
  if (typeof token !== 'string' || !token.trim()) throw new InvalidPlayPurchase()
  const paid = await verifyPlay(play, token, userId)
  if (!paid) return { status: 'pending' }
  const product = products.find(item => item.playProductId === paid.productId)
  if (!product) throw new InvalidPlayPurchase()
  const finalized = product.kind === 'coins' ? paid.consumed : paid.acknowledged
  await fulfill(config, { product, userId, provider: 'play', reference: token, purchasedAt: paid.completedAt, finalized })
  if (!finalized) {
    const finish = product.kind === 'coins' ? consumePlay : acknowledgePlay
    await finish(play, token, paid.productId)
  }
  return { status: 'credited' }
}
