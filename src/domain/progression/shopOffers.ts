import { CAR_IDS } from '../carId.js'
import { SHOP_PREVIEW_ITEMS, isShopKey, sameShopKey, type ShopItemId, type ShopKey } from './shopCatalog.js'

export interface ShopWindow {
  readonly startsAt: number
  readonly endsAt: number
}

export interface ShopDiscount extends ShopWindow {
  readonly price: number
}

export interface ShopListing extends ShopKey {
  readonly published: boolean
  readonly price: number
  readonly featured?: boolean
  readonly window?: ShopWindow
  readonly discount?: ShopDiscount
}

export interface ShopConfig {
  readonly revision: number
  readonly rate: number
  readonly listings: readonly ShopListing[]
  readonly nextTransitionAt?: number
}

export interface ShopOffer extends ShopKey {
  readonly price: number
  readonly rate: number
  readonly revision: number
  readonly basePrice?: number
  readonly salePrice?: number
  readonly featured?: boolean
  readonly availableUntil?: number
  readonly nextTransitionAt?: number
}

export interface ShopConfigAudit {
  readonly previous: ShopConfig
  readonly config: ShopConfig
  readonly actor: string
  readonly publishedAt: number
}

export interface ShopConfigWorkspace {
  readonly config: ShopConfig
  readonly history: readonly ShopConfigAudit[]
}

const PRICES = { metallic: 200, chrome: 200, pearlescent: 300, neon: 100, streaks: 100, smoke: 100, lightTrails: 200 } satisfies Record<ShopItemId, number>
export const MAX_SHOP_RATE = 1_000
export const MAX_SHOP_PRICE = 1_000_000

export const DEFAULT_SHOP_CONFIG: ShopConfig = {
  revision: 1, rate: 5,
  listings: CAR_IDS.flatMap(car => SHOP_PREVIEW_ITEMS.map(item => ({ car, item, price: PRICES[item], published: true }))),
}

export function isShopAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function isShopUtcInstant(value: unknown): value is number {
  // Keep UTC dates representable by the native Studio date-time controls.
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 253_402_300_799_999
}

function within(window: ShopWindow | undefined, nowUtc: number): boolean {
  return window === undefined || (window.startsAt <= nowUtc && nowUtc < window.endsAt)
}

function listingTransition(listing: ShopListing, nowUtc: number): number | undefined {
  if (!listing.published) return undefined
  if (listing.window && nowUtc < listing.window.startsAt) return listing.window.startsAt
  if (!within(listing.window, nowUtc)) return undefined
  const candidates = [listing.window?.endsAt, listing.discount?.startsAt, listing.discount?.endsAt]
    .filter((at): at is number => at !== undefined && at > nowUtc)
  return candidates.length ? Math.min(...candidates) : undefined
}

export function nextShopTransition(config: ShopConfig, nowUtc: number): number | undefined {
  if (!Number.isSafeInteger(nowUtc)) throw new RangeError('Invalid shop clock')
  const candidates = config.listings.map(listing => listingTransition(listing, nowUtc))
    .filter((at): at is number => at !== undefined)
  if (config.nextTransitionAt !== undefined && config.nextTransitionAt > nowUtc) candidates.push(config.nextTransitionAt)
  return candidates.length ? Math.min(...candidates) : undefined
}

export function publicShopConfig(config: ShopConfig, nowUtc: number): ShopConfig {
  const nextTransitionAt = nextShopTransition(config, nowUtc)
  const listings = config.listings.filter(listing => listing.published && within(listing.window, nowUtc))
    .map(({ discount, ...listing }) => discount && within(discount, nowUtc) ? { ...listing, discount } : listing)
  return {
    revision: config.revision, rate: config.rate, listings,
    ...(nextTransitionAt !== undefined ? { nextTransitionAt } : {}),
  }
}

export function resolveOffer(config: ShopConfig, key: ShopKey, nowUtc: number): ShopOffer | null {
  if (!Number.isSafeInteger(nowUtc)) throw new RangeError('Invalid shop clock')
  const listing = config.listings.find(entry => sameShopKey(entry, key))
  if (!listing?.published || !within(listing.window, nowUtc) || !isShopAmount(listing.price) || !isShopAmount(config.rate)) return null
  const discount = listing.discount && within(listing.discount, nowUtc) ? listing.discount.price : undefined
  const nextTransitionAt = listingTransition(listing, nowUtc)
  return {
    car: listing.car, item: listing.item, price: discount ?? listing.price, rate: config.rate, revision: config.revision,
    basePrice: listing.price,
    ...(discount !== undefined ? { salePrice: discount } : {}),
    ...(listing.featured ? { featured: true } : {}),
    ...(listing.window ? { availableUntil: listing.window.endsAt } : {}),
    ...(nextTransitionAt !== undefined ? { nextTransitionAt } : {}),
  }
}

function plainRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function knownFields(value: Record<string, unknown>, accepted: readonly string[]): boolean {
  return Object.keys(value).every(key => accepted.includes(key))
}

function boundedAmount(value: unknown, max: number): value is number {
  return isShopAmount(value) && value <= max
}

function decodeWindow(value: Record<string, unknown>): ShopWindow | undefined {
  const { startsAt, endsAt } = value
  if (!isShopUtcInstant(startsAt) || !isShopUtcInstant(endsAt) || startsAt >= endsAt) return undefined
  return { startsAt, endsAt }
}

function decodeListingWindow(value: unknown): ShopWindow | undefined {
  const record = plainRecord(value)
  return record && knownFields(record, ['startsAt', 'endsAt']) ? decodeWindow(record) : undefined
}

function decodeDiscount(value: unknown, basePrice: number): ShopDiscount | undefined {
  const record = plainRecord(value)
  if (!record || !knownFields(record, ['startsAt', 'endsAt', 'price']) || !boundedAmount(record.price, basePrice - 1))
    return undefined
  const window = decodeWindow(record)
  return window ? { ...window, price: record.price } : undefined
}

function decodeListing(value: unknown): ShopListing | undefined {
  const record = plainRecord(value)
  if (!record || !knownFields(record, ['car', 'item', 'published', 'price', 'featured', 'window', 'discount'])) return undefined
  const { car, item, price, published, featured, window, discount } = record
  const key = { car, item }
  if (!isShopKey(key) || typeof published !== 'boolean' || !boundedAmount(price, MAX_SHOP_PRICE)) return undefined
  if (featured !== undefined && typeof featured !== 'boolean') return undefined
  const listingWindow = decodeListingWindow(window)
  const sale = decodeDiscount(discount, price)
  if ((window !== undefined && !listingWindow) || (discount !== undefined && !sale)) return undefined
  return {
    ...key, published, price,
    ...(featured ? { featured } : {}),
    ...(listingWindow ? { window: listingWindow } : {}),
    ...(sale ? { discount: sale } : {}),
  }
}

function decodeListings(listings: unknown): ShopListing[] | undefined {
  if (!Array.isArray(listings) || listings.length > DEFAULT_SHOP_CONFIG.listings.length) return undefined
  const result: ShopListing[] = []
  for (const value of listings) {
    const listing = decodeListing(value)
    if (!listing || result.some(existing => sameShopKey(existing, listing))) return undefined
    result.push(listing)
  }
  return result
}

export function decodeShopConfig(value: unknown): ShopConfig | undefined {
  const record = plainRecord(value)
  if (!record || !knownFields(record, ['revision', 'rate', 'listings', 'nextTransitionAt'])) return undefined
  const { revision, rate, nextTransitionAt } = record
  if (!isShopAmount(revision) || !boundedAmount(rate, MAX_SHOP_RATE)) return undefined
  if (nextTransitionAt !== undefined && !isShopUtcInstant(nextTransitionAt)) return undefined
  const listings = decodeListings(record.listings)
  if (!listings) return undefined
  return { revision, rate, listings, ...(nextTransitionAt !== undefined ? { nextTransitionAt } : {}) }
}

export function decodeShopConfigAudit(value: unknown): ShopConfigAudit | undefined {
  const record = plainRecord(value)
  if (!record) return undefined
  const { actor, publishedAt } = record
  if (typeof actor !== 'string' || !/^\d{1,128}$/.test(actor) || !isShopUtcInstant(publishedAt)) return undefined
  const previous = decodeShopConfig(record.previous)
  const config = decodeShopConfig(record.config)
  if (!previous || !config || config.revision !== previous.revision + 1) return undefined
  return { previous, config, actor, publishedAt }
}

export function decodeShopConfigWorkspace(value: unknown): ShopConfigWorkspace | undefined {
  const record = plainRecord(value)
  if (!record || !Array.isArray(record.history)) return undefined
  const config = decodeShopConfig(record.config)
  const history: ShopConfigAudit[] = []
  for (const value of record.history) {
    const audit = decodeShopConfigAudit(value)
    if (!audit) return undefined
    history.push(audit)
  }
  return config ? { config, history } : undefined
}
