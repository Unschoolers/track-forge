import { CAR_SPECS } from '@/domain/config'
import type { CarId } from '@/domain/model'
import { PAINT_COLORS, type PaintChoice } from '@/domain/progression/carPaint'
import { SLEIGH_SKIN_ID, vehicleSkinDefinition, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { createCarArtwork } from './carPicker'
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

  function update(car: CarId, skin: VehicleSkinId | undefined, paint: PaintChoice | undefined): void {
    const key = JSON.stringify([car, skin, paint])
    if (key === previous) return
    previous = key
    const spec = CAR_SPECS[car]
    root.style.setProperty('--car-color', spec.color)
    name.textContent = spec.name
    role.textContent = spec.role

    function updateFinish() {
      if (previous !== key) return
      const parts = [
        skin ? vehicleSkinDefinition(skin).label : undefined,
        paint && paint !== 'factory' && skin !== SLEIGH_SKIN_ID ? `${PAINT_COLORS[paint].label} paint` : undefined,
      ].filter(Boolean)
      if (parts.length) {
        finish.textContent = parts.join(' · ')
        info.append(finish)
      } else finish.remove()
    }

    const image = createCarArtwork(car, skin, skin === SLEIGH_SKIN_ID ? 'factory' : paint, updateFinish)
    image.classList.replace('car-silhouette', 'selected-car-art')
    root.querySelector('.selected-car-art')?.remove()
    root.prepend(image)
    updateFinish()
  }

  return { element: root, update }
}
