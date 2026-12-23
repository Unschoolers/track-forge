import { isCarId, type CarId } from '../carId.js'

export const SHOP_FINISHES = ['metallic', 'chrome', 'pearlescent'] as const
export const SHOP_EFFECTS = ['neon', 'streaks', 'smoke', 'lightTrails'] as const
export const SHOP_PREVIEW_ITEMS = [...SHOP_FINISHES, ...SHOP_EFFECTS] as const
export type ShopFinish = typeof SHOP_FINISHES[number]
export type ShopEffect = typeof SHOP_EFFECTS[number]
export type ShopItemId = typeof SHOP_PREVIEW_ITEMS[number]

export function isShopFinish(value: unknown): value is ShopFinish {
  return SHOP_FINISHES.some(finish => finish === value)
}

export function isShopEffect(value: unknown): value is ShopEffect {
  return SHOP_EFFECTS.some(effect => effect === value)
}
export interface ShopKey {
  readonly car: CarId
  readonly item: ShopItemId
}

export function isShopItemId(value: unknown): value is ShopItemId {
  return SHOP_PREVIEW_ITEMS.some(item => item === value)
}

export function isShopKey(value: unknown): value is ShopKey {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) return false
  return 'car' in value && isCarId(value.car) && 'item' in value && isShopItemId(value.item)
}

export function sameShopKey(left: ShopKey, right: ShopKey): boolean {
  return left.car === right.car && left.item === right.item
}
