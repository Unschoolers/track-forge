import { CAR_IDS, isCarId, type CarId } from '../carId.js'
import { getCarPaint, PAINT_IDS, type PaintChoice, type PaintColor, type PaintGarage } from './carPaint.js'
import type { ShopKey } from './shopCatalog.js'
import { matchesVehicleSkin, SLEIGH_SKIN_ID, type VehicleSkinId } from './vehicleSkins.js'

export interface ShopAppearance {
  readonly car: CarId
  readonly paint: PaintChoice
  readonly skin?: VehicleSkinId | undefined
  readonly finish: 'matte' | 'metallic'
  readonly neon?: PaintColor | undefined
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
  if (item === 'metallic') {
    const body = skin && skin !== SLEIGH_SKIN_ID ? { skin } : {}
    return { car, paint: equipped, ...body, finish: 'metallic' }
  }
  if (item !== 'neon' || !color || !effectPalette(garage).includes(color)) return undefined
  const paint = skin === SLEIGH_SKIN_ID ? 'factory' : equipped
  return { car, paint, ...(skin ? { skin } : {}), finish: 'matte', neon: color }
}

/** Re-evaluate after any asynchronous artwork load or account refresh. */
export function isShopTrialAppearance(
  appearance: ShopAppearance, garage: PaintGarage | undefined, skin?: VehicleSkinId,
): boolean {
  const { car, paint, finish, neon } = appearance
  const item = finish === 'metallic' ? 'metallic' : 'neon'
  const expected = resolveShopAppearance({ car, garage, skin, item, color: neon })
  return expected !== undefined && expected.paint === paint && expected.skin === appearance.skin &&
    expected.finish === finish && expected.neon === neon
}
