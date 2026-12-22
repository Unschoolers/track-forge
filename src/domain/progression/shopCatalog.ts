import { isCarId, type CarId } from '../carId.js'

export const SHOP_PREVIEW_ITEMS = ['metallic', 'neon'] as const
export type ShopItemId = typeof SHOP_PREVIEW_ITEMS[number]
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
