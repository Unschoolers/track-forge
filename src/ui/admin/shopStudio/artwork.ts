import { withShopEffectPreview } from '@/presentation/shopEffectPreview'
import { PAINT_COLORS, paintOwner, type PaintGarage } from '@/domain/progression/carPaint'
import { resolveShopAppearance } from '@/domain/progression/shopAppearance'
import { sameShopKey, type ShopKey } from '@/domain/progression/shopCatalog'
import { getVehicleBodyBitmap, loadVehicleBitmapArt } from '@/presentation/vehicleBitmapArt'
import { createShopVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { createUiSurface, element } from '@/ui/dom'
import { listingName } from './schedule'

const SAMPLE_NEON = 'gold'
const SAMPLE_GARAGE: PaintGarage = { [paintOwner(SAMPLE_NEON)]: { owned: [SAMPLE_NEON], equipped: 'factory' } }

/** Same appearance resolver and bitmap pipeline as the Garage, using a sample earned color. */
export function createShopStudioArtwork() {
  const art = createUiSurface('div', 'shop-studio-art', 'artwork')
  let current: ShopKey | undefined
  async function show(key: ShopKey): Promise<void> {
    if (current && sameShopKey(current, key)) return
    current = key
    art.replaceChildren(element('p', 'admin-muted', 'Loading vehicle preview…'))
    try {
      await loadVehicleBitmapArt()
      if (current !== key) return
      const appearance = resolveShopAppearance({ ...key, garage: SAMPLE_GARAGE, color: SAMPLE_NEON })
      const source = getVehicleBodyBitmap(key.car)
      if (!appearance || !source) throw new Error('Vehicle preview is unavailable.')
      const image = withShopEffectPreview(createShopVehicleBitmap(source, appearance), appearance)
      image.setAttribute('role', 'img')
      image.setAttribute('aria-label', appearance.finish === 'matte' ? `${listingName(key)} in Gold` : `${listingName(key)} finish`)
      if (appearance.neon) art.style.setProperty('--shop-preview-glow', PAINT_COLORS[appearance.neon].swatch)
      else art.style.removeProperty('--shop-preview-glow')
      art.replaceChildren(image)
    } catch {
      if (current !== key) return
      art.style.removeProperty('--shop-preview-glow')
      art.replaceChildren(element('p', 'admin-muted', 'Vehicle preview is unavailable. Choose a listing to retry.'))
      current = undefined
    }
  }
  return { element: art, show, dispose: () => { current = undefined } }
}
