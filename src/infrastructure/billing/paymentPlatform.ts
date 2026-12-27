import { Capacitor, registerPlugin } from '@capacitor/core'
import { type PaymentPlatform, type PaymentProvider, PlayBillingError, type PlayProduct,
  type PlayPurchase } from '../../application/progression/billingClient'
import { androidRelease } from '../updates/androidRelease'

const PLUGIN_NAME = 'TrackForgeBilling'

const nativeBilling = registerPlugin<{
  listProducts(options: { productIds: string[] }): Promise<unknown>
  purchase(options: { productId: string; accountId: string }): Promise<unknown>
  listPurchases(): Promise<unknown>
}>(PLUGIN_NAME)

function readRecord(value: unknown): Record<string, unknown> {
  if (isRecord(value)) return value
  throw new Error('Invalid Google Play Billing response.')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function readProduct(value: unknown): PlayProduct {
  const { productId, price } = readRecord(value)
  if (!nonBlank(productId) || !nonBlank(price)) throw new Error('Invalid Google Play product.')
  return { productId, price }
}

function readPurchase(value: unknown): PlayPurchase {
  const { productId, purchaseToken, state, acknowledged, accountId } = readRecord(value)
  if (!nonBlank(productId) || !nonBlank(purchaseToken) || (state !== 'pending' && state !== 'purchased') ||
      typeof acknowledged !== 'boolean') throw new Error('Invalid Google Play purchase.')
  return { productId, purchaseToken, state, acknowledged, ...(nonBlank(accountId) ? { accountId } : {}) }
}

function nativeFailure(error: unknown): PlayBillingError {
  const code = isRecord(error) ? error.code : undefined
  if (code === 'cancelled' || code === 'already_owned' || code === 'disconnected') return new PlayBillingError(code)
  if (code === 'product_unavailable' || code === 'not_available') return new PlayBillingError('unavailable')
  return new PlayBillingError('unknown')
}

const play: PaymentProvider = {
  kind: 'play',
  async listProducts(productIds) {
    const { products } = readRecord(await nativeBilling.listProducts({ productIds: [...productIds] }))
    if (!Array.isArray(products)) throw new Error('Invalid Google Play product list.')
    return products.map(readProduct)
  },
  async purchase(productId, accountId) {
    try {
      return readPurchase(readRecord(await nativeBilling.purchase({ productId, accountId })).purchase)
    } catch (error) {
      throw nativeFailure(error)
    }
  },
  async listPurchases() {
    const { purchases } = readRecord(await nativeBilling.listPurchases())
    if (!Array.isArray(purchases)) throw new Error('Invalid Google Play purchase list.')
    return purchases.map(readPurchase)
  },
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && !('__TAURI__' in window) && !('__TAURI_INTERNALS__' in window) &&
    (window.location.protocol === 'https:' || window.location.protocol === 'http:')
}

function currentProvider(): PaymentProvider {
  const platform = Capacitor.getPlatform()
  if (Capacitor.isNativePlatform()) {
    return platform === 'android' && androidRelease()?.channel === 'play' && Capacitor.isPluginAvailable(PLUGIN_NAME)
      ? play : { kind: 'unavailable' }
  }
  if (platform === 'web' && isBrowser()) return { kind: 'stripe', redirect: url => window.location.assign(url) }
  return { kind: 'unavailable' }
}

function checkoutAttemptKey(owner: string, id: string): string {
  return `trackforge:checkout:${encodeURIComponent(owner)}:${encodeURIComponent(id)}`
}

const checkoutAttempts: NonNullable<PaymentPlatform['checkoutAttempts']> = {
  read(owner, id) {
    try {
      const value = window.sessionStorage.getItem(checkoutAttemptKey(owner, id))
      return value && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value) ? value : undefined
    } catch {
      // Browsers may disable tab storage. The client still deduplicates in memory.
      return undefined
    }
  },
  write(owner, id, requestId) {
    try {
      window.sessionStorage.setItem(checkoutAttemptKey(owner, id), requestId)
    } catch {
      return undefined
    }
  },
  clear(owner, id) {
    try {
      window.sessionStorage.removeItem(checkoutAttemptKey(owner, id))
    } catch {
      return undefined
    }
  },
}

/** Resolve the provider on use, after the installed Android release may have loaded. */
export function paymentPlatform(): PaymentPlatform {
  return { current: currentProvider, checkoutAttempts }
}
