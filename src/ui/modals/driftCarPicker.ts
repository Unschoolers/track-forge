import { CAR_SPECS } from '@/domain/config'
import { DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, DRIFT_MAX } from '@/domain/race/driftBuild'
import { CAR_IDS, type CarId } from '@/domain/model'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import { createCarPicker, updateCarPicker } from '@/ui/components/carPicker'
import { createAllocationMeter, DRIFT_LABELS } from '@/ui/components/tuningStatPresentation'
import { button, element } from '@/ui/dom'
import type { UiControllerPort } from '@/ui/uiHostPorts'

export function driftCarPicker(initial: CarId, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>,
  selected: (car: CarId) => void) {
  let car = initial
  const tune = button('Tune', 'drift-tune', () => controller.dispatch({ type: 'tune-drift', car }))
  const appearance = button('Appearance', 'drift-appearance', () => controller.dispatch({ type: 'appearance-drift', car }))
  const actions = element('div', 'setup-car-actions')
  actions.setAttribute('role', 'group')
  actions.setAttribute('aria-label', 'Selected car actions')
  actions.append(tune, appearance)
  const state = controller.snapshot()
  const options = { showSummary: false, appearances: raceShopAppearances(state) }
  const vehicles = createCarPicker(car, value => {
    car = value
    updateCarPicker(vehicles, car, options)
    refresh()
  }, options)
  vehicles.classList.add('race-preparation-picker')

  const builds = state.preferences.driftBuilds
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
    tune.setAttribute('aria-label', `Tune ${CAR_SPECS[car].name}`)
    appearance.setAttribute('aria-label', `Appearance for ${CAR_SPECS[car].name}`)
    selected(car)
  }

  refresh()
  return { vehicles, actions, car: () => car }
}
