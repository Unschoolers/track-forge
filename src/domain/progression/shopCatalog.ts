import type { CarId } from '../carId.js'

export const SHOP_PREVIEW_ITEMS = ['metallic', 'neon'] as const
export type ShopItemId = typeof SHOP_PREVIEW_ITEMS[number]
export interface ShopKey {
  readonly car: CarId
  readonly item: ShopItemId
}
