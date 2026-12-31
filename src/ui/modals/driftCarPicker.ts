import { CAR_SPECS } from '@/domain/config'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { CAR_IDS, type CarId } from '@/domain/model'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { element } from '@/ui/dom'
import { createMenuAction, createMenuChoices } from '@/ui/menu/menuControls'

const cars = CAR_IDS.map(value => ({ value, label: CAR_SPECS[value].name }))

export function driftCarPicker(initial: CarId, controller: Pick<UiControllerPort, 'dispatch'>) {
  let car = initial
  const tune = createMenuAction('', 'drift-tune', () => controller.dispatch({ type: 'tune-drift', car }))
  const image = element('img')
  image.alt = ''
  const caption = element('span')
  tune.append(image, caption, createRaceIcon('back', 'drift-tune-chevron'))
  function selectCar(value: CarId) {
    car = value
    image.src = vehicleBitmapUrl(car)
    caption.textContent = `Tune ${CAR_SPECS[car].name}`
  }
  selectCar(car)
  const vehicles = createMenuChoices('Car', cars, car, selectCar)
  return { vehicles: vehicles.element, tune, car: () => car }
}
