import type { AppSnapshot } from '@/application/appState'
import type { CarId } from '@/domain/model'
import { createPreparationCarPicker } from '@/ui/components/racePreparationLayout'
import type { UiControllerPort } from '@/ui/uiHostPorts'

export function arcadeGarage(state: AppSnapshot, initial: CarId, controller: Pick<UiControllerPort, 'dispatch'>, select: (car: CarId) => void) {
  const picker = createPreparationCarPicker(initial, state, {
    discipline: 'race',
    select: car => {
      picker.update(car, state)
      select(car)
    },
    garage: {
      tune: { action: 'arcade-tune', activate: car => controller.dispatch({ type: 'open-garage', returnTo: 'arcade', car }) },
      appearance: { action: 'arcade-appearance', activate: car =>
        controller.dispatch({ type: 'open-garage', returnTo: 'arcade', car, restoreTab: 'paint' }) },
    },
  })
  picker.vehicles.classList.add('arcade-garage')
  return picker.vehicles
}
