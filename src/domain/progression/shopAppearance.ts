import { CAR_IDS, isCarId, type CarId } from '../carId.js'
import { getCarPaint, PAINT_IDS, type PaintChoice, type PaintColor, type PaintGarage } from './carPaint.js'
import { isShopEffect, isShopFinish, SHOP_EFFECTS, type ShopEffect, type ShopFinish, type ShopItemId, type ShopKey } from './shopCatalog.js'
import { matchesVehicleSkin, SLEIGH_SKIN_ID, type VehicleSkinId } from './vehicleSkins.js'

export interface ShopAppearance {
  readonly car: CarId
  readonly paint: PaintChoice
  readonly skin?: VehicleSkinId | undefined
  readonly finish: 'matte' | ShopFinish
  readonly neon?: PaintColor | undefined
  readonly streaks?: PaintColor | undefined
  readonly smoke?: PaintColor | undefined
  readonly lightTrails?: PaintColor | undefined
}

/** Overlay one trial item on the confirmed look while preserving the trial body. */
export function shopAppearanceWithTrial(equipped: ShopAppearance | undefined, trial: ShopAppearance | undefined): ShopAppearance | undefined {
  if (!trial || trial.car !== equipped?.car) return trial ?? equipped
  return {
    ...trial, finish: trial.finish === 'matte' ? equipped.finish : trial.finish,
    neon: trial.neon ?? equipped.neon, streaks: trial.streaks ?? equipped.streaks, smoke: trial.smoke ?? equipped.smoke,
    lightTrails: trial.lightTrails ?? equipped.lightTrails,
  }
}

interface PreviewInput extends ShopKey {
  readonly garage: PaintGarage | undefined
  readonly skin?: VehicleSkinId | undefined
  readonly color?: PaintColor | undefined
}

/** Include legacy owned swatches once in atlas order. Factory art grants no color. */
export function effectPalette(garage: PaintGarage | undefined): readonly PaintColor[] {
  const earned = new Set(CAR_IDS.flatMap(car => getCarPaint(garage, car).owned))
  return PAINT_IDS.filter(color => earned.has(color))
}

export function resolveShopAppearance(input: PreviewInput): ShopAppearance | undefined {
  const { car, garage, item, color, skin } = input
  if (!isCarId(car) || (skin !== undefined && !matchesVehicleSkin(skin, car))) return undefined
  const equipped = getCarPaint(garage, car).equipped
  if (isShopFinish(item)) {
    const body = skin && skin !== SLEIGH_SKIN_ID ? { skin } : {}
    return { car, paint: equipped, ...body, finish: item }
  }
  if (!isShopEffect(item) || !color || !effectPalette(garage).includes(color)) return undefined
  const paint = skin === SLEIGH_SKIN_ID ? 'factory' : equipped
  return { car, paint, ...(skin ? { skin } : {}), finish: 'matte', [item]: color }
}

export function shopEffectColor(appearance: Pick<ShopAppearance, ShopEffect> | undefined, item: ShopItemId | undefined): PaintColor | undefined {
  return isShopEffect(item) ? appearance?.[item] : undefined
}

/** A trial has one finish or one colored effect. */
export function shopTrialItem(appearance: ShopAppearance): ShopItemId | undefined {
  const effects = SHOP_EFFECTS.filter(item => appearance[item] !== undefined)
  if (appearance.finish === 'matte') return effects.length === 1 ? effects[0] : undefined
  return isShopFinish(appearance.finish) && !effects.length ? appearance.finish : undefined
}

/** Re-evaluate after any asynchronous artwork load or account refresh. */
export function isShopTrialAppearance(
  appearance: ShopAppearance, garage: PaintGarage | undefined, skin?: VehicleSkinId,
): boolean {
  const { car, paint, finish } = appearance
  const item = shopTrialItem(appearance)
  if (!item) return false
  const color = shopEffectColor(appearance, item)
  const expected = resolveShopAppearance({ car, garage, skin, item, color })
  return expected !== undefined && expected.paint === paint && expected.skin === appearance.skin &&
    expected.finish === finish && shopEffectColor(expected, item) === color
}
