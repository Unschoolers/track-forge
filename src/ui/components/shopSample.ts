import { withShopEffectPreview } from '@/presentation/shopEffectPreview'
import { PAINT_COLORS, paintOwner, type PaintGarage } from '@/domain/progression/carPaint'
import { resolveShopAppearance } from '@/domain/progression/shopAppearance'
import type { ShopKey } from '@/domain/progression/shopCatalog'
import { getVehicleBodyBitmap, loadVehicleBitmapArt } from '@/presentation/vehicleBitmapArt'
import { createShopVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { shopDisplayName } from './shopPreview'

const SAMPLE_COLOR = 'gold'
const SAMPLE_GARAGE: PaintGarage = { [paintOwner(SAMPLE_COLOR)]: { owned: [SAMPLE_COLOR], equipped: 'factory' } }

/** Neutral catalog example. No player ownership or equipment is needed. */
export async function shopSample(key: ShopKey) {
  await loadVehicleBitmapArt()
  const appearance = resolveShopAppearance({ ...key, garage: SAMPLE_GARAGE, color: SAMPLE_COLOR })
  const source = getVehicleBodyBitmap(key.car)
  if (!appearance || !source) throw new Error('Vehicle preview is unavailable.')
  const image = withShopEffectPreview(createShopVehicleBitmap(source, appearance), appearance)
  image.setAttribute('role', 'img')
  const name = shopDisplayName(key)
  image.setAttribute('aria-label', appearance.finish === 'matte' ? `${name} in Gold` : `${name} finish`)
  const glow = appearance.neon ? PAINT_COLORS[appearance.neon].swatch : undefined
  return { image, glow }
}
