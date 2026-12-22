import type { CarId } from '../carId.js'
import { getCarPaint, type PaintColor, type PaintGarage } from './carPaint.js'
import { effectPalette, type ShopAppearance } from './shopAppearance.js'
import { SHOP_EFFECTS, type ShopEffect } from './shopCatalog.js'
import { ownsShopItem, type ShopWallet } from './shopWallet.js'
import { matchesVehicleSkin, SLEIGH_SKIN_ID, type VehicleSkinId } from './vehicleSkins.js'

interface EquippedAppearanceInput {
  readonly car: CarId
  readonly garage: PaintGarage | undefined
  readonly skin?: VehicleSkinId | undefined
  readonly wallet?: ShopWallet | undefined
}

/** Resolve the confirmed per-car selection without changing its saved equipment. */
export function equippedShopAppearance({ car, garage, skin, wallet }: EquippedAppearanceInput): ShopAppearance {
  const body = matchesVehicleSkin(skin, car) ? skin : undefined
  const paint = body === SLEIGH_SKIN_ID ? 'factory' : getCarPaint(garage, car).equipped
  const appearance: ShopAppearance = { car, paint, ...(body ? { skin: body } : {}), finish: 'matte' }
  const equipped = wallet?.equipped[car]
  if (!wallet || !equipped) return appearance
  const finish = body !== SLEIGH_SKIN_ID && equipped.finish && ownsShopItem(wallet, { car, item: equipped.finish })
    ? equipped.finish : 'matte'
  const colors = effectPalette(garage)
  const effects: Partial<Record<ShopEffect, PaintColor>> = {}
  for (const item of SHOP_EFFECTS) {
    const color = equipped[item]
    if (color && colors.includes(color) && ownsShopItem(wallet, { car, item })) effects[item] = color
  }
  return { ...appearance, finish, ...effects }
}
