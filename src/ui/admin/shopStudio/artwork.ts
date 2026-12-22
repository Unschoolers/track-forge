import { sameShopKey, type ShopKey } from '@/domain/progression/shopCatalog'
import { shopSample } from '@/ui/components/shopSample'
import { createUiSurface, element } from '@/ui/dom'

/** Same appearance resolver and bitmap pipeline as the Garage, using a sample earned color. */
export function createShopStudioArtwork() {
  const art = createUiSurface('div', 'shop-studio-art', 'artwork')
  let current: ShopKey | undefined
  async function show(key: ShopKey): Promise<void> {
    if (current && sameShopKey(current, key)) return
    current = key
    art.replaceChildren(element('p', 'admin-muted', 'Loading vehicle preview…'))
    try {
      const { image, glow } = await shopSample(key)
      if (current !== key) return
      if (glow) art.style.setProperty('--shop-preview-glow', glow)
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
