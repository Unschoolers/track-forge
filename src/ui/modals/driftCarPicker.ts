import { CAR_SPECS } from '@/domain/config'
import { DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, DRIFT_MAX } from '@/domain/race/driftBuild'
import { CAR_IDS, type CarId } from '@/domain/model'
import { createCarPicker, updateCarPicker } from '@/ui/components/carPicker'
import { createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { createAllocationMeter, DRIFT_LABELS } from '@/ui/components/tuningStatPresentation'
import { button, element } from '@/ui/dom'
import type { UiControllerPort } from '@/ui/uiHostPorts'

export function driftCarPicker(initial: CarId, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>,
  selected: (car: CarId) => void) {
  let car = initial
  const tune = button('', 'drift-tune', () => controller.dispatch({ type: 'tune-drift', car }))
  const caption = element('span')
  tune.append(createHomeNavigationIcon('garage'), caption)
  const options = { showSummary: false }
  const vehicles = createCarPicker(car, value => {
    car = value
    updateCarPicker(vehicles, car, options)
    refresh()
  }, options)
  vehicles.classList.add('race-preparation-picker')

  const builds = controller.snapshot().preferences.driftBuilds
  for (const id of CAR_IDS) {
    const choice = vehicles.querySelector(`[data-car="${id}"]`)
    const build = builds?.[id] ?? DEFAULT_DRIFT_BUILD
    const { meter, description } = createAllocationMeter(DRIFT_ATTRIBUTES, build, DRIFT_LABELS, DRIFT_MAX)
    meter.removeAttribute('aria-hidden')
    meter.setAttribute('role', 'img')
    meter.setAttribute('aria-label', description)
    choice?.append(meter)
  }

  function refresh() {
    caption.textContent = `Tune ${CAR_SPECS[car].name}`
    selected(car)
  }

  refresh()
  return { vehicles, tune, car: () => car }
}
