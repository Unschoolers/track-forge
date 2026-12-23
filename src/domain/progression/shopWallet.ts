import { isCarId, type CarId } from '../carId.js'
import { isPaintColor, type PaintColor } from './paintColors.js'
import { isShopEffect, isShopFinish, isShopKey, sameShopKey, SHOP_EFFECTS, type ShopFinish, type ShopKey } from './shopCatalog.js'

export interface ShopEquipment {
  readonly finish?: ShopFinish
  readonly neon?: PaintColor
  readonly streaks?: PaintColor
  readonly smoke?: PaintColor
  readonly lightTrails?: PaintColor
}

export interface ShopWallet {
  readonly coins: number
  readonly owned: readonly ShopKey[]
  readonly equipped: Readonly<Partial<Record<CarId, ShopEquipment>>>
}

export function emptyShopWallet(): ShopWallet {
  return { coins: 0, owned: [], equipped: {} }
}

export function ownsShopItem(wallet: Pick<ShopWallet, 'owned'>, key: ShopKey): boolean {
  return wallet.owned.some(item => sameShopKey(item, key))
}

export function isShopEquipment(value: unknown): value is ShopEquipment {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([key, part]) => {
    if (key === 'finish') return isShopFinish(part)
    return isShopEffect(key) && isPaintColor(part)
  })
}

export function ownsEquipment(owned: readonly ShopKey[], car: CarId, equipment: ShopEquipment): boolean {
  return (!equipment.finish || ownsShopItem({ owned }, { car, item: equipment.finish })) &&
    SHOP_EFFECTS.every(item => !equipment[item] || ownsShopItem({ owned }, { car, item }))
}

function validEquipment(value: unknown, owned: readonly ShopKey[]): value is ShopWallet['equipped'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([car, outfit]) => isCarId(car) && isShopEquipment(outfit) && ownsEquipment(owned, car, outfit))
}

export function decodeShopWallet(value: unknown): ShopWallet | null {
  if (value === undefined) return emptyShopWallet()
  if (!value || typeof value !== 'object' || !('coins' in value && 'owned' in value && 'equipped' in value)) return null
  const { coins, owned, equipped } = value
  if (typeof coins !== 'number' || !Number.isSafeInteger(coins) || coins < 0) return null
  if (!Array.isArray(owned) || !owned.every(isShopKey)) return null
  if (new Set(owned.map(key => `${key.car}/${key.item}`)).size !== owned.length || !validEquipment(equipped, owned)) return null
  return { coins, owned, equipped }
}
