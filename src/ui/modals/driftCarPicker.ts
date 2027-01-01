import { CAR_SPECS } from '@/domain/config'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { CAR_IDS, type CarId } from '@/domain/model'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import type { AppSnapshot } from '@/application/appState'
import { createCarPicker, updateCarPicker } from '@/ui/components/carPicker'
import { createPreparationCarActions } from '@/ui/components/racePreparationLayout'
import type { UiControllerPort } from '@/ui/uiHostPorts'

function pickerOptions(state: AppSnapshot, course: string) {
  const bests = state.career?.progress.driftMastery?.[course]?.soloBests
  return { showSummary: false, masteredCars: CAR_IDS.filter(car => bests?.[car]),
    masteryLabel: 'Verified Drift finish with this car', appearances: raceShopAppearances(state), tuning: state.preferences.driftBuilds ?? DEFAULT_DRIFT_BUILDS }
}

export function driftCarPicker(initial: CarId, course: string, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>,
  selected: (car: CarId) => void) {
  let car = initial
  let options = pickerOptions(controller.snapshot(), course)
  let optionsKey = JSON.stringify(options)
  const { group, tuneButton, appearanceButton } = createPreparationCarActions(
    { action: 'drift-tune', activate: () => controller.dispatch({ type: 'tune-drift', car }) },
    { action: 'drift-appearance', activate: () => controller.dispatch({ type: 'appearance-drift', car }) },
  )
  const vehicles = createCarPicker(car, value => {
    update(value, controller.snapshot())
    selected(car)
  }, options)
  vehicles.append(group)

  function refreshLabels(): void {
    tuneButton?.setAttribute('aria-label', `Tune ${CAR_SPECS[car].name}`)
    appearanceButton?.setAttribute('aria-label', `Appearance for ${CAR_SPECS[car].name}`)
  }

  function update(value: CarId, state: AppSnapshot): void {
    const next = pickerOptions(state, course)
    const key = JSON.stringify(next)
    if (value === car && key === optionsKey) return
    car = value
    options = next
    optionsKey = key
    updateCarPicker(vehicles, car, options)
    refreshLabels()
  }

  refreshLabels()
  return { vehicles, update, car: () => car }
}
