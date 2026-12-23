import type { AppSnapshot } from '@/application/appState'
import { CAR_IDS, type CarId } from '@/domain/model'
import { equippedShopAppearance } from '@/domain/progression/shopEquipmentAppearance'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'

type AppearanceSnapshot = Pick<AppSnapshot, 'quests' | 'raceShopAppearances'>

/** Prefer the confirmed account appearance, including while its snapshot is retained offline. */
export function raceShopAppearance(snapshot: AppearanceSnapshot, car: CarId): ShopAppearance {
  return snapshot.raceShopAppearances?.[car] ?? equippedShopAppearance({
    car, garage: snapshot.quests?.ledger.paintGarage,
    skin: equippedVehicleSkin(snapshot.quests, car), wallet: snapshot.quests?.shop,
  })
}

export function raceShopAppearances(snapshot: AppearanceSnapshot): Readonly<Record<CarId, ShopAppearance>> {
  return Object.fromEntries(CAR_IDS.map(car => [car, raceShopAppearance(snapshot, car)])) as Record<CarId, ShopAppearance>
}
