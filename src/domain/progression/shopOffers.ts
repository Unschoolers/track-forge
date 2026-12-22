import { CAR_IDS } from '../carId.js'
import { SHOP_PREVIEW_ITEMS, sameShopKey, type ShopItemId, type ShopKey } from './shopCatalog.js'

export interface ShopListing extends ShopKey {
  readonly published: boolean
  readonly price: number
}

export interface ShopConfig {
  readonly revision: number
  readonly rate: number
  readonly listings: readonly ShopListing[]
}

export interface ShopOffer extends ShopKey {
  readonly price: number
  readonly rate: number
  readonly revision: number
}

const PRICES = { metallic: 200, neon: 100 } satisfies Record<ShopItemId, number>

export const DEFAULT_SHOP_CONFIG: ShopConfig = {
  revision: 1, rate: 5,
  listings: CAR_IDS.flatMap(car => SHOP_PREVIEW_ITEMS.map(item => ({ car, item, price: PRICES[item], published: true }))),
}

export function isShopAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function publicShopConfig(config: ShopConfig, nowUtc: number): ShopConfig {
  if (!Number.isSafeInteger(nowUtc)) throw new RangeError('Invalid shop clock')
  return { ...config, listings: config.listings.filter(listing => listing.published) }
}

export function resolveOffer(config: ShopConfig, key: ShopKey, nowUtc: number): ShopOffer | null {
  const listing = publicShopConfig(config, nowUtc).listings.find(entry => sameShopKey(entry, key))
  if (!listing || !isShopAmount(listing.price) || !isShopAmount(config.rate)) return null
  return { car: listing.car, item: listing.item, price: listing.price, rate: config.rate, revision: config.revision }
}
