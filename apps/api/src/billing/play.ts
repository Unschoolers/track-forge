import { createHash } from 'node:crypto'
import { JWT } from 'google-auth-library'
import { HTTP_STATUS } from '../http/httpStatus.js'

export const PLAY_PACKAGE_NAME = 'io.trackforge.app'
const APPLICATION_URL = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PLAY_PACKAGE_NAME}`
const PURCHASES_URL = `${APPLICATION_URL}/purchases`
const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
const REQUEST_TIMEOUT_MS = 10_000
const AMOUNT_LOOKUP_TIMEOUT_MS = 2_000
const NANOS_PER_UNIT = 1_000_000_000n
const DECIMAL_BASE = 10n
const NO_FRACTION = 0n

export interface PlayConfig {
  readonly clientEmail: string
  readonly privateKey: string
  readonly testMode?: boolean
}

interface VerifiedPlayPurchase {
  readonly productId: string
  readonly consumed: boolean
  readonly acknowledged: boolean
  readonly completedAt: number
  readonly orderId?: string
}

export class InvalidPlayPurchase extends Error {
  constructor() {
    super('Invalid Google Play purchase.')
    this.name = 'InvalidPlayPurchase'
  }
}

export class CanceledPlayPurchase extends InvalidPlayPurchase {}

let publisher: JWT | undefined

export function playAccountId(userId: string): string {
  return createHash('sha256').update(`${PLAY_PACKAGE_NAME}:play-account:${userId}`).digest('hex')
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
    const signal = options.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    return await fetch(url, { ...options, headers, redirect: 'error', signal })
  } catch {
    // Client errors can contain credential headers and URLs with raw purchase tokens.
    throw new Error('Could not contact Google Play.')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function playRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

function wasConsumed(state: unknown): boolean {
  if (state === 'CONSUMPTION_STATE_CONSUMED') return true
  if (state === 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED') return false
  throw new InvalidPlayPurchase()
}

function readPurchasedItem(items: unknown): Pick<VerifiedPlayPurchase, 'productId' | 'consumed'> {
  if (!Array.isArray(items) || items.length !== 1) throw new InvalidPlayPurchase()
  const item = playRecord(items[0])
  const productId = item?.productId
  const offer = playRecord(item?.productOfferDetails)
  if (typeof productId !== 'string' || !productId || !offer) throw new InvalidPlayPurchase()

  // Google Play defaults an omitted purchase quantity to one.
  const { quantity = 1, refundableQuantity, consumptionState } = offer
  if (quantity !== 1 || (refundableQuantity !== undefined && refundableQuantity !== 1)) {
    throw new InvalidPlayPurchase()
  }
  return { productId, consumed: wasConsumed(consumptionState) }
}

export function matchesPlayMode(config: PlayConfig, purchase: Record<string, unknown>): boolean {
  return config.testMode ? playRecord(purchase.testPurchaseContext)?.fopType === 'TEST' : purchase.testPurchaseContext === undefined
}

export function playPurchaseState(purchase: Record<string, unknown>): unknown {
  return playRecord(purchase.purchaseStateContext)?.purchaseState
}

export function readPaidPlayPurchase(purchase: Record<string, unknown>): VerifiedPlayPurchase {
  if (playPurchaseState(purchase) !== 'PURCHASED') throw new InvalidPlayPurchase()

  const { acknowledgementState, purchaseCompletionTime } = purchase
  if (acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_PENDING' &&
      acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED') throw new InvalidPlayPurchase()
  const completedAt = typeof purchaseCompletionTime === 'string' ? Date.parse(purchaseCompletionTime) : NaN
  if (!Number.isFinite(completedAt) || completedAt < 0) throw new InvalidPlayPurchase()

  const paid = {
    ...readPurchasedItem(purchase.productLineItem),
    acknowledged: acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    completedAt,
  }
  const orderId = playOrderId(purchase.orderId)
  return orderId ? { ...paid, orderId } : paid
}

export function playOrderId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/.test(value) ? value : undefined
}

async function playResponse(response: Response, object: 'purchase' | 'order'): Promise<Record<string, unknown>> {
  if (!response.ok) throw new Error(`Google Play ${object} lookup failed (HTTP ${response.status}).`)
  let payload: Record<string, unknown> | undefined
  try {
    payload = playRecord(await response.json())
  } catch {
    throw new Error(`Google Play returned an unreadable ${object} response.`)
  }
  if (!payload) throw new Error(`Google Play returned an invalid ${object} response.`)
  return payload
}

export async function lookupPlayPurchase(config: PlayConfig, token: string): Promise<Record<string, unknown>> {
  const response = await requestPlay(config, `${PURCHASES_URL}/productsv2/tokens/${tokenPath(token)}`, { method: 'GET' })
  if (response.status === HTTP_STATUS.badRequest || response.status === HTTP_STATUS.notFound ||
      response.status === HTTP_STATUS.gone) throw new InvalidPlayPurchase()
  return playResponse(response, 'purchase')
}

export async function lookupPlayOrder(
  config: PlayConfig,
  token: string,
  orderId: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!playOrderId(orderId)) throw new InvalidPlayPurchase()
  const response = await requestPlay(config, `${APPLICATION_URL}/orders/${encodeURIComponent(orderId)}`, {
    method: 'GET', signal: signal ?? null,
  })
  const order = await playResponse(response, 'order')
  if (order.orderId !== orderId || order.purchaseToken !== token) throw new InvalidPlayPurchase()
  return order
}

interface PlayOrderAmount {
  readonly amountMinor: number
  readonly currency: string
}

function totalNanos(units: unknown, nanos: unknown): bigint | undefined {
  if (typeof units !== 'string' || !/^\d{1,19}$/.test(units)) return undefined
  if (typeof nanos !== 'number' || !Number.isSafeInteger(nanos) || nanos < 0 || BigInt(nanos) >= NANOS_PER_UNIT) return undefined
  return BigInt(units) * NANOS_PER_UNIT + BigInt(nanos)
}

function minorUnits(money: Record<string, unknown>): PlayOrderAmount | undefined {
  const { currencyCode, units = '0', nanos = 0 } = money
  if (typeof currencyCode !== 'string' || !/^[A-Z]{3}$/.test(currencyCode)) return undefined
  const total = totalNanos(units, nanos)
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode }).resolvedOptions().maximumFractionDigits
  if (total === undefined || digits === undefined) return undefined
  const scaledNanos = total * (DECIMAL_BASE ** BigInt(digits))
  if (scaledNanos % NANOS_PER_UNIT !== NO_FRACTION) return undefined
  const amountMinor = Number(scaledNanos / NANOS_PER_UNIT)
  return Number.isSafeInteger(amountMinor) ? { amountMinor, currency: currencyCode.toLowerCase() } : undefined
}

export async function readPlayOrderAmount(config: PlayConfig, token: string, orderId: string): Promise<PlayOrderAmount | undefined> {
  try {
    const order = await lookupPlayOrder(config, token, orderId, AbortSignal.timeout(AMOUNT_LOOKUP_TIMEOUT_MS))
    const total = playRecord(order.total)
    return order.state === 'PROCESSED' && total ? minorUnits(total) : undefined
  } catch {
    // A missing or inaccessible reporting record does not invalidate the verified payment.
    return undefined
  }
}

export async function verifyPlay(config: PlayConfig, token: string, userId: string): Promise<VerifiedPlayPurchase | null> {
  const purchase = await lookupPlayPurchase(config, token)
  if (purchase.obfuscatedExternalAccountId !== playAccountId(userId) || !matchesPlayMode(config, purchase)) {
    throw new InvalidPlayPurchase()
  }
  const state = playPurchaseState(purchase)
  if (state === 'PENDING') return null
  if (state === 'CANCELLED') throw new CanceledPlayPurchase()
  return readPaidPlayPurchase(purchase)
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
