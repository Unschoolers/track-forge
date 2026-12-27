import { OAuth2Client, type TokenPayload } from 'google-auth-library'
import {
  InvalidPlayPurchase,
  lookupPlayOrder,
  lookupPlayPurchase,
  matchesPlayMode,
  PLAY_PACKAGE_NAME,
  type PlayConfig,
  playOrderId,
  playPurchaseState,
  playRecord,
  readPaidPlayPurchase,
} from './play.js'

const ONE_TIME_PRODUCT_PURCHASED = 1
const ONE_TIME_PRODUCT_CANCELED = 2
const VOIDED_ONE_TIME_PRODUCT = 2
const FULL_REFUND = 1
const PARTIAL_QUANTITY_REFUND = 2
const MAX_TOKEN_LENGTH = 8192
const MAX_NOTIFICATION_LENGTH = 32768
const MILLISECONDS_PER_SECOND = 1000
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com']
const google = new OAuth2Client()

export interface PlayNotificationConfig extends PlayConfig {
  readonly audience: string
  readonly pushEmail: string
}

export class InvalidPlayNotification extends Error {
  override readonly name = 'InvalidPlayNotification'

  constructor(readonly reason: 'authentication' | 'payload' = 'payload') {
    super('Invalid Google Play notification.')
  }
}

interface PlayNotice {
  readonly provider: 'play'
  readonly eventId: string
  readonly reference: string
  readonly occurredAt: number
}

interface PlayPurchaseIdentity {
  readonly accountId?: string
  readonly productId?: string
  readonly orderId?: string
}

type PlayNotification =
  | (PlayNotice & PlayPurchaseIdentity & { readonly reason: 'canceled' | 'voided' })
  | (PlayNotice & PlayPurchaseIdentity & {
    readonly reason: 'purchased'
    readonly accountId: string
    readonly productId: string
  })

type PlaySignal =
  | (PlayNotice & { readonly reason: 'purchased' | 'canceled'; readonly sku: string })
  | (PlayNotice & { readonly reason: 'voided'; readonly orderId: string })

function matchesPushIdentity(config: PlayNotificationConfig, claims: TokenPayload | undefined): boolean {
  return claims?.aud === config.audience && GOOGLE_ISSUERS.includes(claims.iss)
    && claims.email === config.pushEmail && claims.email_verified === true
    && Number.isFinite(claims.exp) && claims.exp > Date.now() / MILLISECONDS_PER_SECOND
}

async function requirePushIdentity(config: PlayNotificationConfig, authorization: string): Promise<void> {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization)?.[1]
  if (!token || token.length > MAX_TOKEN_LENGTH) throw new InvalidPlayNotification('authentication')
  let certificates: Awaited<ReturnType<OAuth2Client['getFederatedSignonCertsAsync']>>
  try {
    certificates = await google.getFederatedSignonCertsAsync()
  } catch {
    throw new Error('Google push identity verification is unavailable.')
  }
  let claims: TokenPayload | undefined
  try {
    const ticket = await google.verifySignedJwtWithCertsAsync(token, certificates.certs, config.audience, GOOGLE_ISSUERS)
    claims = ticket.getPayload()
  } catch {
    // Google verification errors may contain portions of the supplied credential.
    throw new InvalidPlayNotification('authentication')
  }
  if (!matchesPushIdentity(config, claims)) throw new InvalidPlayNotification('authentication')
}

function parseNotificationJson(raw: string): Record<string, unknown> {
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    throw new InvalidPlayNotification()
  }
  const record = playRecord(payload)
  if (!record) throw new InvalidPlayNotification()
  return record
}

function readPlayMessage(raw: string) {
  if (raw.length > MAX_NOTIFICATION_LENGTH) throw new InvalidPlayNotification()
  const message = playRecord(parseNotificationJson(raw).message)
  const { data, messageId: eventId } = message ?? {}
  if (typeof eventId !== 'string' || !/^[\w-]{1,128}$/.test(eventId)
      || typeof data !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(data)) {
    throw new InvalidPlayNotification()
  }
  const payload = parseNotificationJson(Buffer.from(data, 'base64').toString('utf8'))
  if (payload.packageName !== PLAY_PACKAGE_NAME) throw new InvalidPlayNotification()
  const time = payload.eventTimeMillis
  const occurredAt = typeof time === 'string' && /^\d+$/.test(time) ? Number(time) : NaN
  if (!Number.isSafeInteger(occurredAt) || occurredAt <= 0) throw new InvalidPlayNotification()
  return { payload, eventId, occurredAt }
}

function purchaseToken(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > MAX_TOKEN_LENGTH || /\s/.test(value)) {
    throw new InvalidPlayNotification()
  }
  return value
}

function readVoidedNotice(common: Omit<PlayNotice, 'reference'>, voided: Record<string, unknown>): PlaySignal | null {
  if (voided.productType !== VOIDED_ONE_TIME_PRODUCT) return null
  const orderId = playOrderId(voided.orderId)
  if (!orderId || (voided.refundType !== FULL_REFUND && voided.refundType !== PARTIAL_QUANTITY_REFUND)) {
    throw new InvalidPlayNotification()
  }
  return { ...common, reason: 'voided', reference: purchaseToken(voided.purchaseToken), orderId }
}

function readProductNotice(common: Omit<PlayNotice, 'reference'>, product: Record<string, unknown>): PlaySignal | null {
  const type = product.notificationType
  if (type !== ONE_TIME_PRODUCT_PURCHASED && type !== ONE_TIME_PRODUCT_CANCELED) return null
  if (typeof product.sku !== 'string' || !product.sku) throw new InvalidPlayNotification()
  const reason = type === ONE_TIME_PRODUCT_PURCHASED ? 'purchased' : 'canceled'
  return { ...common, reason, reference: purchaseToken(product.purchaseToken), sku: product.sku }
}

function readPlaySignal(raw: string): PlaySignal | null {
  const { payload, eventId, occurredAt } = readPlayMessage(raw)
  const common = { provider: 'play' as const, eventId, occurredAt }
  const voided = playRecord(payload.voidedPurchaseNotification)
  const product = playRecord(payload.oneTimeProductNotification)
  if (voided && product) throw new InvalidPlayNotification()
  if (voided) return readVoidedNotice(common, voided)
  return product ? readProductNotice(common, product) : null
}

function playPurchaseIdentity(purchase: Record<string, unknown>): PlayPurchaseIdentity {
  const accountId = purchase.obfuscatedExternalAccountId
  const items = purchase.productLineItem
  const item = Array.isArray(items) && items.length === 1 ? playRecord(items[0]) : undefined
  const productId = item?.productId
  const orderId = playOrderId(purchase.orderId)
  return {
    ...(typeof accountId === 'string' && /^[a-f0-9]{64}$/.test(accountId) ? { accountId } : {}),
    ...(typeof productId === 'string' && productId ? { productId } : {}),
    ...(orderId ? { orderId } : {}),
  }
}

function readOneTimeSignal(
  { sku, ...notice }: Extract<PlaySignal, { sku: string }>,
  purchase: Record<string, unknown>,
  identity: PlayPurchaseIdentity,
): PlayNotification | null {
  if (identity.productId && identity.productId !== sku) throw new InvalidPlayNotification()
  const state = playPurchaseState(purchase)
  if (notice.reason === 'canceled') {
    if (state !== 'CANCELLED') throw new Error('Google Play has not confirmed the purchase cancellation.')
    return { ...notice, ...identity, reason: 'canceled' }
  }
  if (state === 'CANCELLED') return null
  if (state !== 'PURCHASED') throw new Error('Google Play has not confirmed the purchase.')
  if (!identity.accountId) return null
  const { productId, orderId } = readPaidPlayPurchase(purchase)
  return { ...notice, reason: 'purchased', productId, accountId: identity.accountId, ...(orderId ? { orderId } : {}) }
}

async function readVoidedSignal(
  config: PlayNotificationConfig,
  signal: Extract<PlaySignal, { reason: 'voided' }>,
  purchase: Record<string, unknown>,
  identity: PlayPurchaseIdentity,
): Promise<PlayNotification> {
  if (identity.orderId && identity.orderId !== signal.orderId) throw new InvalidPlayNotification()
  if (identity.orderId === signal.orderId && playPurchaseState(purchase) === 'CANCELLED') {
    return { ...identity, ...signal }
  }
  const order = await lookupPlayOrder(config, signal.reference, signal.orderId)
  if (order.state !== 'REFUNDED' && order.state !== 'PARTIALLY_REFUNDED' && order.state !== 'CANCELED') {
    throw new Error('Google Play has not confirmed the voided order.')
  }
  return { ...identity, ...signal }
}

export async function verifyPlayNotification(
  config: PlayNotificationConfig,
  raw: string,
  authorization: string,
): Promise<PlayNotification | null> {
  await requirePushIdentity(config, authorization)
  const signal = readPlaySignal(raw)
  if (!signal) return null
  try {
    const purchase = await lookupPlayPurchase(config, signal.reference)
    if (!matchesPlayMode(config, purchase)) return null
    const identity = playPurchaseIdentity(purchase)
    return signal.reason === 'voided'
      ? await readVoidedSignal(config, signal, purchase, identity)
      : readOneTimeSignal(signal, purchase, identity)
  } catch (error) {
    if (error instanceof InvalidPlayPurchase) throw new InvalidPlayNotification()
    throw error
  }
}
