import { type CarId, isCarId } from '@/domain/carId'
import { titleArtworkByCar } from '@/ui/components/titlePresentation'
import { createUiSurface, element } from '@/ui/dom'

export function cupArtwork(car: CarId, copy: HTMLElement) {
  const panel = createUiSurface('section', 'admin-cup-spotlight', 'artwork')
  const image = element('img')
  image.alt = ''
  image.src = titleArtworkByCar[car]
  panel.append(image, copy)
  return panel
}

export function draftArtwork(title: HTMLInputElement, car: HTMLSelectElement) {
  const copy = element('div')
  const heading = element('h2')
  const update = () => { heading.textContent = title.value.trim() || 'Create a Cup' }
  title.addEventListener('input', update)
  update()
  copy.append(element('p', 'admin-kicker', 'PRIVATE DRAFT'), heading)
  const panel = cupArtwork(isCarId(car.value) ? car.value : 'blue', copy)
  const image = panel.querySelector('img')
  car.addEventListener('change', () => {
    if (image && isCarId(car.value)) image.src = titleArtworkByCar[car.value]
  })
  return panel
}
