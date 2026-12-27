import { createHash } from 'node:crypto'
import { JWT } from 'google-auth-library'
import { HTTP_STATUS } from '../http/httpStatus.js'

const PACKAGE_NAME = 'io.trackforge.app'
const PURCHASES_URL = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE_NAME}/purchases`
const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
const REQUEST_TIMEOUT_MS = 10_000

export interface PlayConfig {
  readonly clientEmail: string
  readonly privateKey: string
}

interface VerifiedPlayPurchase {
  readonly productId: string
  readonly consumed: boolean
  readonly acknowledged: boolean
  readonly completedAt: number
}

export class InvalidPlayPurchase extends Error {
  constructor() {
    super('Invalid Google Play purchase.')
    this.name = 'InvalidPlayPurchase'
  }
}

let publisher: JWT | undefined

export function playAccountId(userId: string): string {
  return createHash('sha256').update(`${PACKAGE_NAME}:play-account:${userId}`).digest('hex')
}

function playPublisher(config: PlayConfig): JWT {
  const key = config.privateKey.replace(/\\n/g, '\n')
  if (publisher?.email === config.clientEmail && publisher.key === key) return publisher
  publisher = new JWT({
    email: config.clientEmail,
    key,
    scopes: [ANDROID_PUBLISHER_SCOPE],
    transporterOptions: { timeout: REQUEST_TIMEOUT_MS },
  })
  return publisher
}

function tokenPath(token: string): string {
  if (!token || token === '.' || token === '..') throw new InvalidPlayPurchase()
  try {
    return encodeURIComponent(token)
  } catch {
    throw new InvalidPlayPurchase()
  }
}

async function requestPlay(config: PlayConfig, url: string, options: RequestInit): Promise<Response> {
  try {
    const { token } = await playPublisher(config).getAccessToken()
    if (!token) throw new Error('Missing Google Play access token.')
    const headers = new Headers(options.headers)
    headers.set('Authorization', `Bearer ${token}`)
    return await fetch(url, { ...options, headers, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  } catch {
    // Client errors can contain credential headers and URLs with raw purchase tokens.
    throw new Error('Could not contact Google Play.')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function wasConsumed(state: unknown): boolean {
  if (state === 'CONSUMPTION_STATE_CONSUMED') return true
  if (state === 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED') return false
  throw new InvalidPlayPurchase()
}

function readPurchasedItem(items: unknown): Pick<VerifiedPlayPurchase, 'productId' | 'consumed'> {
  if (!Array.isArray(items) || items.length !== 1) throw new InvalidPlayPurchase()
  const item: unknown = items[0]
  if (!isRecord(item)) throw new InvalidPlayPurchase()
  const { productId, productOfferDetails: offer } = item
  if (typeof productId !== 'string' || !productId || !isRecord(offer)) throw new InvalidPlayPurchase()

  // Google Play defaults an omitted purchase quantity to one.
  const { quantity = 1, refundableQuantity, consumptionState } = offer
  if (quantity !== 1 || (refundableQuantity !== undefined && refundableQuantity !== 1)) {
    throw new InvalidPlayPurchase()
  }
  return { productId, consumed: wasConsumed(consumptionState) }
}

function readPurchase(purchase: unknown, userId: string): VerifiedPlayPurchase | null {
  if (!isRecord(purchase) || purchase.obfuscatedExternalAccountId !== playAccountId(userId) ||
      purchase.testPurchaseContext !== undefined) throw new InvalidPlayPurchase()

  const { purchaseStateContext } = purchase
  if (!isRecord(purchaseStateContext)) throw new InvalidPlayPurchase()
  if (purchaseStateContext.purchaseState === 'PENDING') return null
  if (purchaseStateContext.purchaseState !== 'PURCHASED') throw new InvalidPlayPurchase()

  const { acknowledgementState, purchaseCompletionTime } = purchase
  if (acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_PENDING' &&
      acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED') throw new InvalidPlayPurchase()
  const completedAt = typeof purchaseCompletionTime === 'string' ? Date.parse(purchaseCompletionTime) : NaN
  if (!Number.isFinite(completedAt) || completedAt < 0) throw new InvalidPlayPurchase()

  return {
    ...readPurchasedItem(purchase.productLineItem),
    acknowledged: acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    completedAt,
  }
}

export async function verifyPlay(config: PlayConfig, token: string, userId: string): Promise<VerifiedPlayPurchase | null> {
  const response = await requestPlay(config, `${PURCHASES_URL}/productsv2/tokens/${tokenPath(token)}`, { method: 'GET' })
  if (response.status === HTTP_STATUS.badRequest || response.status === HTTP_STATUS.notFound ||
      response.status === HTTP_STATUS.gone) throw new InvalidPlayPurchase()
  if (!response.ok) throw new Error(`Google Play purchase lookup failed (HTTP ${response.status}).`)

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('Google Play returned an unreadable purchase response.')
  }
  return readPurchase(payload, userId)
}

async function finishPlayPurchase(
  config: PlayConfig,
  token: string,
  productId: string,
  action: 'acknowledge' | 'consume',
): Promise<void> {
  const url = `${PURCHASES_URL}/products/${encodeURIComponent(productId)}/tokens/${tokenPath(token)}:${action}`
  const options = action === 'acknowledge'
    ? { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }
    : { method: 'POST' }
  const response = await requestPlay(config, url, options)
  if (!response.ok) throw new Error(`Google Play purchase ${action} failed (HTTP ${response.status}).`)
}

export function acknowledgePlay(config: PlayConfig, token: string, productId: string): Promise<void> {
  return finishPlayPurchase(config, token, productId, 'acknowledge')
}

export function consumePlay(config: PlayConfig, token: string, productId: string): Promise<void> {
  return finishPlayPurchase(config, token, productId, 'consume')
}
