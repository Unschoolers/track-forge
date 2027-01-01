import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { CAR_SPECS } from '@/domain/config'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { carAppearanceLabels, carArtworkKey, createCarArtwork } from './carPicker'
import { createUiSurface, element } from '@/ui/dom'

/** Artwork and description for the currently selected solo race car. */
export function createSelectedRaceCar() {
  const root = createUiSurface('div', 'selected-race-car', 'artwork')
  const info = element('div', 'selected-car-info')
  const name = element('strong', 'selected-car-name')
  const role = element('span', 'selected-car-role')
  const finish = element('span', 'selected-car-finish')
  info.append(name, role)
  root.append(info)
  let previous: string | undefined

  function update(appearance: ShopAppearance): void {
    const key = carArtworkKey(appearance)
    if (key === previous) return
    previous = key
    const spec = CAR_SPECS[appearance.car]
    root.style.setProperty('--car-color', spec.color)
    name.textContent = vehicleBodyLabel(appearance.car)
    role.textContent = spec.role

    function updateFinish() {
      if (previous !== key) return
      const labels = carAppearanceLabels(appearance)
      const parts = [labels.skin, labels.paint, labels.finish].filter(Boolean)
      if (parts.length) {
        finish.textContent = parts.join(' · ')
        info.append(finish)
      } else finish.remove()
    }

    const image = createCarArtwork(appearance, updateFinish)
    image.classList.replace('car-silhouette', 'selected-car-art')
    root.querySelector('.selected-car-art')?.remove()
    root.prepend(image)
    updateFinish()
  }

  return { element: root, update }
}
